const { createHash, createPublicKey, verify } = require('node:crypto');
const { readFileSync } = require('node:fs');

const [installer, version] = process.argv.slice(2);
const { plugins: { updater: { pubkey } } } = require('../src-tauri/tauri.conf.json');
const decode = value => Buffer.from(value.trim(), 'base64').toString('utf8').trimEnd().split(/\r?\n/);
const [, encodedKey] = decode(pubkey);
const [, encodedSignature, trustedComment, encodedGlobalSignature] = decode(readFileSync(`${installer}.sig`, 'utf8'));
const key = Buffer.from(encodedKey, 'base64');
const signature = Buffer.from(encodedSignature, 'base64');
const comment = trustedComment.replace(/^trusted comment: /, '');
const algorithm = signature.subarray(0, 2).toString();
if (key.length !== 42 || signature.length !== 74 || !['Ed', 'ED'].includes(algorithm)
    || !key.subarray(2, 10).equals(signature.subarray(2, 10))) {
  throw new Error('Invalid Tauri signature or signing key.');
}
const publicKey = createPublicKey({
  key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), key.subarray(10)]),
  type: 'spki',
  format: 'der'
});
const installerBytes = readFileSync(installer);
const signedBytes = algorithm === 'ED' ? createHash('blake2b512').update(installerBytes).digest() : installerBytes;
const signatureBytes = signature.subarray(10);
if (!verify(null, signedBytes, publicKey, signatureBytes)
    || !verify(null, Buffer.concat([signatureBytes, Buffer.from(comment)]), publicKey, Buffer.from(encodedGlobalSignature, 'base64'))
    || !comment.split('\t').includes(`version:${version}`)) {
  throw new Error(`Tauri signature does not verify the installer and version ${version}.`);
}
