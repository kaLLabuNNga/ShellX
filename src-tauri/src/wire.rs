use crate::session::{Input, Ready, Request, Session};
use anyhow::{bail, Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    sync::mpsc::Receiver,
};
use zeroize::Zeroizing;

const IAC: u8 = 255;
const SE: u8 = 240;
const SB: u8 = 250;
const WILL: u8 = 251;
const WONT: u8 = 252;
const DO: u8 = 253;
const DONT: u8 = 254;
const NAWS: u8 = 31;
const TTYPE: u8 = 24;
#[derive(Default)]
enum Parse {
    #[default]
    Data,
    Command,
    Option(u8),
    Sub,
    SubCommand,
}
#[derive(Default)]
struct Telnet {
    state: Parse,
    sub: Vec<u8>,
    local: [bool; 32],
    remote: [bool; 32],
    size: (u16, u16),
    after_cr: bool,
}
impl Telnet {
    fn window(&self) -> Vec<u8> {
        if !self.local[NAWS as usize] {
            return vec![];
        }
        let mut v = vec![IAC, SB, NAWS];
        for b in self
            .size
            .0
            .to_be_bytes()
            .into_iter()
            .chain(self.size.1.to_be_bytes())
        {
            v.push(b);
            if b == IAC {
                v.push(b)
            }
        }
        v.extend([IAC, SE]);
        v
    }
    fn feed(&mut self, bytes: &[u8]) -> (Vec<u8>, Vec<u8>) {
        let mut output = Vec::new();
        let mut reply = Vec::new();
        for &b in bytes {
            self.state = match self.state {
                Parse::Data if b == IAC => Parse::Command,
                Parse::Data => {
                    if !self.after_cr || b != 0 {
                        output.push(b)
                    }
                    self.after_cr = b == 13;
                    Parse::Data
                }
                Parse::Command => match b {
                    IAC => {
                        output.push(IAC);
                        self.after_cr = false;
                        Parse::Data
                    }
                    WILL | WONT | DO | DONT => Parse::Option(b),
                    SB => {
                        self.sub.clear();
                        Parse::Sub
                    }
                    _ => Parse::Data,
                },
                Parse::Option(cmd) => {
                    let i = b as usize;
                    match cmd {
                        DO if matches!(b, 3 | TTYPE | NAWS) => {
                            if !self.local[i] {
                                self.local[i] = true;
                                reply.extend([IAC, WILL, b]);
                                if b == NAWS {
                                    reply.extend(self.window())
                                }
                            }
                        }
                        WILL if matches!(b, 1 | 3) => {
                            if !self.remote[i] {
                                self.remote[i] = true;
                                reply.extend([IAC, DO, b])
                            }
                        }
                        DO => reply.extend([IAC, WONT, b]),
                        WILL => reply.extend([IAC, DONT, b]),
                        DONT if i < 32 && self.local[i] => {
                            self.local[i] = false;
                            reply.extend([IAC, WONT, b])
                        }
                        WONT if i < 32 && self.remote[i] => {
                            self.remote[i] = false;
                            reply.extend([IAC, DONT, b])
                        }
                        _ => {}
                    }
                    Parse::Data
                }
                Parse::Sub if b == IAC => Parse::SubCommand,
                Parse::Sub => {
                    if self.sub.len() < 1024 {
                        self.sub.push(b)
                    }
                    Parse::Sub
                }
                Parse::SubCommand if b == IAC => {
                    if self.sub.len() < 1024 {
                        self.sub.push(b)
                    }
                    Parse::Sub
                }
                Parse::SubCommand => {
                    if b == SE && self.local[TTYPE as usize] && self.sub.starts_with(&[TTYPE, 1]) {
                        reply.extend([IAC, SB, TTYPE, 0]);
                        reply.extend(b"xterm-256color");
                        reply.extend([IAC, SE]);
                    }
                    Parse::Data
                }
            };
        }
        (output, reply)
    }
}
fn encode(text: &str) -> Vec<u8> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    for (i, &b) in bytes.iter().enumerate() {
        out.push(b);
        if b == 13 && bytes.get(i + 1) != Some(&10) {
            out.push(10)
        }
    }
    out
}
pub async fn telnet(
    r: &mut Request,
    s: &Session,
    rx: &mut Receiver<Input>,
    ready: &mut Ready,
) -> Result<()> {
    let port = r.port.filter(|&p| p != 0).context("Invalid Telnet port.")?;
    let mut socket = tokio::time::timeout(
        Duration::from_secs(20),
        tokio::net::TcpStream::connect((r.host.as_str(), port)),
    )
    .await??;
    let mut codec = Telnet {
        size: (r.cols.unwrap_or(80) as u16, r.rows.unwrap_or(24) as u16),
        ..Default::default()
    };
    let mut login = r
        .password
        .take()
        .filter(|p| !p.is_empty())
        .map(Zeroizing::new);
    if login.as_ref().is_some_and(|p| p.contains(['\r', '\n']))
        || r.username.contains(['\r', '\n'])
    {
        bail!("Invalid Telnet credentials.");
    }
    let mut user_sent = false;
    let mut pending = Vec::new();
    let mut buf = [0; 8192];
    let deadline = tokio::time::Instant::now() + Duration::from_secs(60);
    ready.connected(s, port.into(), &r.username);
    loop {
        tokio::select! {
            _ = tokio::time::sleep_until(deadline), if login.is_some() => login = None,
            input=rx.recv()=>match input{
                Some(Input::Data(text))=>{login=None;socket.write_all(&encode(&text)).await?},
                Some(Input::Size(w,h))=>{codec.size=(w as u16,h as u16);socket.write_all(&codec.window()).await?},
                None=>break,_=>{}
            },
            count=socket.read(&mut buf)=>{
                let n=count?; if n==0{break}
                let (out,reply)=codec.feed(&buf[..n]);socket.write_all(&reply).await?;
                if !out.is_empty(){s.output(&out)?;}
                if tokio::time::Instant::now() >= deadline {login=None;}
                if let Some(password)=login.as_ref(){
                    pending.extend(&out);
                    if pending.len()>1024 {pending.drain(..pending.len()-1024);}
                    let text=String::from_utf8_lossy(&pending);
                    let last=text.trim_end_matches([' ','\t']).rsplit(['\n','\r']).next().unwrap_or("").trim().to_ascii_lowercase();
                    if !user_sent && matches!(last.as_str(),"user:"|"username:"|"login:"){
                        socket.write_all(&encode(&format!("{}\r",r.username))).await?;user_sent=true;pending.clear();
                    }else if last=="password:"{
                        let mut bytes = Zeroizing::new(Vec::with_capacity(password.len() + 2));
                        bytes.extend_from_slice(password.as_bytes());
                        bytes.extend_from_slice(b"\r\n");
                        socket.write_all(&bytes).await?;
                        login = None;
                    }
                }
            }
        }
    }
    Ok(())
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialSettings {
    baud_rate: u32,
    data_bits: u8,
    stop_bits: u8,
    parity: String,
    flow: String,
}
#[tauri::command]
pub fn list_serial() -> Result<Vec<Value>, String> {
    serialport::available_ports()
        .map(|list| {
            list.into_iter()
                .map(|p| json!({"path":p.port_name}))
                .collect()
        })
        .map_err(|e| e.to_string())
}
pub async fn serial(
    r: &Request,
    s: &Session,
    rx: &mut Receiver<Input>,
    ready: &mut Ready,
) -> Result<()> {
    use serialport::{DataBits::*, FlowControl, Parity, StopBits};
    let c = r.serial.as_ref().context("Missing serial settings.")?;
    if !(1..=4_000_000).contains(&c.baud_rate) {
        bail!("Invalid baud rate.")
    }
    #[cfg(windows)]
    if !r
        .host
        .strip_prefix("COM")
        .is_some_and(|v| v.parse::<u16>().is_ok_and(|n| n > 0))
    {
        bail!("Invalid COM port.")
    }
    let builder = serialport::new(&r.host, c.baud_rate)
        .data_bits(match c.data_bits {
            5 => Five,
            6 => Six,
            7 => Seven,
            8 => Eight,
            _ => bail!("Invalid data bits."),
        })
        .stop_bits(match c.stop_bits {
            1 => StopBits::One,
            2 => StopBits::Two,
            _ => bail!("Invalid stop bits."),
        })
        .parity(match c.parity.as_str() {
            "odd" => Parity::Odd,
            "even" => Parity::Even,
            "none" => Parity::None,
            #[cfg(windows)]
            "mark" | "space" => Parity::Odd,
            _ => bail!("Unsupported parity."),
        })
        .flow_control(match c.flow.as_str() {
            "hardware" => FlowControl::Hardware,
            "software" => FlowControl::Software,
            "none" => FlowControl::None,
            _ => bail!("Invalid flow control."),
        })
        .timeout(Duration::from_millis(100));
    #[cfg(not(windows))]
    let mut port = builder.open()?;
    #[cfg(windows)]
    let mut port = {
        use serialport::SerialPort;
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Devices::Communication::{
            GetCommState, SetCommState, DCB, MARKPARITY, SPACEPARITY,
        };
        let native = builder.open_native()?;
        if matches!(c.parity.as_str(), "mark" | "space") {
            let handle = native.as_raw_handle();
            let mut dcb = DCB {
                DCBlength: std::mem::size_of::<DCB>() as u32,
                ..Default::default()
            };
            // The COM handle remains owned by native throughout both calls.
            unsafe {
                if GetCommState(handle, &mut dcb) == 0 {
                    return Err(std::io::Error::last_os_error().into());
                }
                dcb.Parity = if c.parity == "mark" {
                    MARKPARITY
                } else {
                    SPACEPARITY
                };
                if SetCommState(handle, &dcb) == 0 {
                    return Err(std::io::Error::last_os_error().into());
                }
            }
        }
        Box::new(native) as Box<dyn SerialPort>
    };
    let mut poll = tokio::time::interval(Duration::from_millis(15));
    let mut buf = [0; 8192];
    ready.connected(s, c.baud_rate, "");
    loop {
        tokio::select! {
            input=rx.recv()=>match input{Some(Input::Data(d))=>port.write_all(d.as_bytes())?,None=>break,_=>{}},
            _=poll.tick()=>{let n=(port.bytes_to_read()? as usize).min(buf.len());if n>0{let got=port.read(&mut buf[..n])?;s.output(&buf[..got])?}}
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fragmented_telnet_negotiation() {
        let mut t = Telnet {
            size: (255, 24),
            ..Default::default()
        };
        assert_eq!(t.feed(&[b'A', 13, IAC]), (vec![65, 13], vec![]));
        assert_eq!(
            t.feed(&[DO, NAWS, 0, b'B']),
            (
                vec![66],
                vec![IAC, WILL, NAWS, IAC, SB, NAWS, 0, 255, 255, 0, 24, IAC, SE]
            )
        );
        assert_eq!(t.feed(&[IAC, DO, NAWS]).1, vec![] as Vec<u8>);
    }
    #[test]
    fn preserves_crlf() {
        assert_eq!(encode("a\rb\r\n"), b"a\r\nb\r\n");
    }
}
