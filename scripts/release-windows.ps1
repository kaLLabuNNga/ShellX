param(
    [ValidatePattern('^\d+\.\d+\.\d+$')][string]$Version,
    [switch]$Plan
)

$ErrorActionPreference = 'Stop'
$releaseRepo = 'kaLLabuNNga/ShellX'
$releaseUrl = "https://github.com/$releaseRepo/releases"
$metadata = @('package.json', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock', 'CHANGELOG.md')
$gitAuth = @('-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential')

function Invoke-Checked([string]$Command, [string[]]$Arguments) {
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Command exited with code $LASTEXITCODE." }
}

function Get-Releases {
    $pages = Invoke-Checked gh @('api', "repos/$releaseRepo/releases", '--paginate', '--slurp') | ConvertFrom-Json -NoEnumerate
    foreach ($page in $pages) { $page }
}

function Get-ReleaseIncrement([string]$Notes) {
    # Only populated sections count. A feature takes precedence over maintenance.
    $increment = 'None'
    $section = ''
    foreach ($line in ($Notes -split '\r?\n')) {
        if ($line -match '^###\s+(.+?)\s*$') {
            $section = $Matches[1]
        } elseif ($line.Trim()) {
            if ($section -eq 'Added') { return 'Minor' }
            $increment = 'Patch'
        }
    }
    return $increment
}

function Assert-Assets($Release, [string]$Folder, [string[]]$Names) {
    foreach ($asset in $Release.assets) {
        if ($asset.name -notin $Names -or $asset.state -ne 'uploaded') { throw "Unexpected asset $($asset.name)." }
        $digest = (Get-FileHash -LiteralPath (Join-Path $Folder $asset.name)).Hash.ToLowerInvariant()
        if ($asset.digest -ne "sha256:$digest") { throw "GitHub digest mismatch for $($asset.name)." }
    }
}

function Test-PublicFeed([string]$ExpectedVersion, [string]$ManifestPath) {
    for ($attempt = 0; $attempt -lt 12; $attempt++) {
        $response = Invoke-WebRequest "$releaseUrl/latest/download/latest.json" -Headers @{'Cache-Control' = 'no-cache'} -TimeoutSec 10 -SkipHttpErrorCheck
        if ($response.StatusCode -eq 200) {
            $published = if ($response.Content -is [string]) { $response.Content } else { [Text.Encoding]::UTF8.GetString($response.Content) }
            if (($ManifestPath -and $published.Trim() -ceq (Get-Content -LiteralPath $ManifestPath -Raw).Trim()) -or
                (!$ManifestPath -and ($published | ConvertFrom-Json).version -eq $ExpectedVersion)) { return }
        }
        if ($attempt -lt 11) { Start-Sleep -Seconds 5 }
    }
    throw "The public update feed has not returned v$ExpectedVersion. Check the published release before retrying."
}

Push-Location (Split-Path -Parent $PSScriptRoot)
$sessionToken = $false
$lock = $null
$original = @{}
$committed = $false
$temporaryPackage = $null
try {
    if (!($env:GH_TOKEN -or $env:GITHUB_TOKEN)) {
        $env:GIT_TERMINAL_PROMPT = '0'
        $env:GCM_INTERACTIVE = 'never'
        $credential = "protocol=https`nhost=github.com`n`n" | git credential fill 2>$null
        $secret = $credential | Where-Object { $_ -clike 'password=*' } | Select-Object -First 1
        if ($secret) { $env:GH_TOKEN = $secret.Substring(9); $sessionToken = $true }
    }
    $origin = Invoke-Checked git @('remote', 'get-url', 'origin')
    if ($origin -notin @("https://github.com/$releaseRepo.git", "https://github.com/$releaseRepo", "git@github.com:$releaseRepo.git")) {
        throw "Unexpected source repository at origin: $origin"
    }
    $repo = Invoke-Checked gh @('api', "repos/$releaseRepo") | ConvertFrom-Json
    if ($repo.visibility -ne 'public') { throw 'The ShellX repository must be public for the update feed to work.' }
    $releases = @(Get-Releases)
    $latest = Invoke-Checked gh @('api', "repos/$releaseRepo/releases/latest", '--jq', '.tag_name')
    $publishedVersion = [version]$latest.TrimStart('v')
    $currentText = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
    $current = [version]$currentText
    $changelog = Get-Content -LiteralPath 'CHANGELOG.md' -Raw
    $pending = [regex]::Match($changelog, '(?ms)^## Unreleased\r?\n(.*?)(?=^## |\z)')
    if (!$pending.Success) { throw 'CHANGELOG.md needs an Unreleased section.' }
    $increment = Get-ReleaseIncrement $pending.Groups[1].Value
    if ($Version) {
        $next = [version]$Version
        $reason = 'Explicit version'
    } elseif ($current -gt $publishedVersion) {
        if ($current.Major -gt $publishedVersion.Major) {
            throw "A major release requires explicit approval. Use -Version $currentText to select it."
        }
        $next = $current
        $reason = 'Prepared project version'
    } elseif ($increment -eq 'Minor') {
        $next = [version]::new($publishedVersion.Major, $publishedVersion.Minor + 1, 0)
        $reason = 'Minor release for new features under Added'
    } elseif ($increment -eq 'Patch') {
        $next = [version]::new($publishedVersion.Major, $publishedVersion.Minor, $publishedVersion.Build + 1)
        $reason = 'Patch release for maintenance changes'
    } else {
        $next = $publishedVersion
    }
    $versionText = $next.ToString(3)
    $tag = "v$versionText"
    if ($next -lt $publishedVersion -or $next -lt $current) { throw 'The release version would go backwards.' }
    if ($next -gt $publishedVersion -and $increment -eq 'None' -and $changelog -notmatch "(?m)^## \[$([regex]::Escape($versionText))\]") {
        throw "Add release notes to Unreleased before publishing $tag."
    }
    if ($Plan) {
        if ($next -eq $publishedVersion) { Write-Output "$tag is already published. A run would synchronize main and verify the live feed." }
        else {
            Write-Output "$reason ($latest -> $tag)."
            Write-Output "Would build, test, sign and publish $tag and push main and the tag to $releaseRepo."
        }
        return
    }

    if ((Invoke-Checked git @('branch', '--show-current')) -ne 'main' -or (Invoke-Checked git @('status', '--porcelain'))) {
        throw 'Commit the intended release changes on main before running the release. Preserve unrelated work separately.'
    }
    New-Item -ItemType Directory -Path 'releases' -Force | Out-Null
    $lock = [IO.File]::Open((Join-Path (Get-Location) 'releases/.publish.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
    Invoke-Checked git ($gitAuth + @('fetch', 'origin', 'main'))
    Invoke-Checked git @('merge-base', '--is-ancestor', 'FETCH_HEAD', 'HEAD')
    if ($next -eq $publishedVersion) {
        Invoke-Checked git ($gitAuth + @('push', 'origin', 'refs/heads/main:refs/heads/main'))
        Test-PublicFeed $versionText
        Write-Output "Main synchronized. $releaseUrl/tag/$tag is already published."
        return
    }

    $draft = $releases | Where-Object tag_name -eq $tag | Select-Object -First 1
    if ($draft -and !$draft.draft) { throw "$tag already exists as a published release." }
    $head = Invoke-Checked git @('rev-parse', 'HEAD')
    $tagCommit = git rev-list -n 1 "refs/tags/$tag" 2>$null
    $resume = $LASTEXITCODE -eq 0
    if ($resume -and ($tagCommit -ne $head -or $current -ne $next)) { throw "Local tag $tag points to a different source state." }
    if ($draft -and !$resume) { throw "An existing draft for $tag must match a locally tagged source commit." }
    $remoteTag = Invoke-Checked git ($gitAuth + @('ls-remote', 'origin', "refs/tags/$tag", "refs/tags/$tag^{}"))
    if ($remoteTag -and (!$resume -or $remoteTag -notcontains "$head`trefs/tags/$tag^{}")) { throw "Remote tag $tag already exists on a different commit." }

    $destination = Join-Path (Get-Location) "releases/$tag"
    $pendingFolder = Join-Path (Get-Location) "releases/.pending-$tag-$head"
    $recover = $current -eq $next -and (Test-Path -LiteralPath $pendingFolder -PathType Container)
    $folder = if ($recover) { $pendingFolder } else { $destination }
    $build = !$resume -and !$recover
    $installer = "ShellX-$versionText-windows-x64-setup.exe"
    $updater = "ShellX-$versionText-windows-x64-updater.exe"
    $zip = "ShellX-$versionText-windows-x64.zip"
    $files = @($installer, "$installer.sig", $updater, $zip, 'latest.json', 'CHANGELOG.md')
    if ((!$resume -or $recover) -and (Test-Path -LiteralPath $destination) -and
        (Get-ChildItem -LiteralPath $destination -Force | Where-Object { !$_.PSIsContainer -or $_.Name -ne 'preview' })) {
        throw "Local release files already exist in $destination."
    }
    if ($build) {
        foreach ($file in $metadata) { $original[$file] = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $file)) }
        foreach ($file in $metadata[0..3]) {
            $text = Get-Content -LiteralPath $file -Raw
            $old = [regex]::Escape($currentText)
            $pattern = if ($file.EndsWith('.lock')) { '(?m)(name = "shellx-desktop"\r?\nversion = ")' + $old + '(")' }
                elseif ($file.EndsWith('.toml')) { '(?m)^(version = ")' + $old + '(")' }
                else { '(?m)^(\s*"version": ")' + $old + '(")' }
            if ([regex]::Matches($text, $pattern).Count -ne 1) { throw "Unexpected version in $file." }
            [IO.File]::WriteAllText((Resolve-Path -LiteralPath $file), [regex]::Replace($text, $pattern, { param($m) $m.Groups[1].Value + $versionText + $m.Groups[2].Value }))
        }
        if ($increment -ne 'None') {
            $eol = if ($changelog.Contains("`r`n")) { "`r`n" } else { "`n" }
            $date = Get-Date -Format 'yyyy-MM-dd'
            $section = "## Unreleased$eol$eol## [$versionText]($releaseUrl/tag/$tag) — $date$eol$eol$($pending.Groups[1].Value.Trim())$eol$eol"
            [IO.File]::WriteAllText((Resolve-Path 'CHANGELOG.md'), $changelog.Remove($pending.Index, $pending.Length).Insert($pending.Index, $section))
        }
    }
    $notes = [regex]::Match((Get-Content CHANGELOG.md -Raw), "(?ms)^## \[$([regex]::Escape($versionText))\][^\r\n]*\r?\n(.*?)(?=^## |\z)").Groups[1].Value.Trim()
    if (!$notes) { throw "CHANGELOG.md has no release notes for $tag." }
    $sourceUrl = Invoke-Checked node @('-p', "require('./scripts/windows-license-files.cjs').sourceUrl")
    $notes += "`n`n[Download the corresponding source code for $tag]($sourceUrl)."

    if ($build) {
        $rustBin = Join-Path $env:USERPROFILE '.cargo/bin'
        if (!(Get-Command cargo -ErrorAction SilentlyContinue) -and (Test-Path (Join-Path $rustBin 'cargo.exe'))) {
            $env:Path = "$rustBin;$env:Path"
        }
        Invoke-Checked pnpm @('install', '--frozen-lockfile')
        $temporaryKey = !$env:TAURI_SIGNING_PRIVATE_KEY
        $oldPassword = $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD
        if ($temporaryKey) {
            $env:TAURI_SIGNING_PRIVATE_KEY = Join-Path $env:USERPROFILE '.tauri/shellx-updater.key'
            if (!(Test-Path -LiteralPath $env:TAURI_SIGNING_PRIVATE_KEY -PathType Leaf)) { throw 'The ShellX Tauri signing key is missing.' }
            $passwordFile = Join-Path $env:USERPROFILE '.tauri/shellx-updater.password.dpapi'
            if (!$oldPassword -and (Test-Path -LiteralPath $passwordFile)) {
                $secure = (Get-Content -LiteralPath $passwordFile -Raw).Trim() | ConvertTo-SecureString
                $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = [Net.NetworkCredential]::new('', $secure).Password
            }
        }
        $config = New-TemporaryFile
        try {
            [IO.File]::WriteAllText($config.FullName, '{"bundle":{"createUpdaterArtifacts":true}}')
            $configPath = "$($config.FullName).json"
            Move-Item -LiteralPath $config.FullName -Destination $configPath
            Invoke-Checked pnpm @('exec', 'tauri', 'build', '--ci', '--config', $configPath, '--', '--locked')
        } finally {
            Remove-Item -LiteralPath $config.FullName, "$($config.FullName).json" -ErrorAction SilentlyContinue
            if ($temporaryKey) { Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY -ErrorAction SilentlyContinue }
            $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $oldPassword
        }
        Invoke-Checked node (@('--test') + @(Get-ChildItem 'tests/*.test.mjs' | ForEach-Object FullName))
        Invoke-Checked cargo @('test', '--manifest-path', 'src-tauri/Cargo.toml', '--release', '--locked')
        Invoke-Checked pnpm @('run', 'test:tauri')
        $unexpected = Invoke-Checked git @('diff', '--name-only') | Where-Object { $_ -notin $metadata }
        if ($unexpected) { throw "The build changed unexpected tracked files: $($unexpected -join ', ')" }
        $folder = Invoke-Checked node @('scripts/package-windows.cjs', '--stage-updater')
        if ((Split-Path -Parent $folder) -ne (Split-Path -Parent $destination) -or
            (Split-Path -Leaf $folder) -cnotmatch '^\.package-[a-zA-Z0-9]{6}$') {
            throw 'Unexpected staging folder.'
        }
        $temporaryPackage = $folder
        Copy-Item -LiteralPath 'CHANGELOG.md' -Destination (Join-Path $folder 'CHANGELOG.md')
        # GitHub counts each asset separately. Keep the signed bytes identical.
        Copy-Item -LiteralPath (Join-Path $folder $installer) -Destination (Join-Path $folder $updater)
        $signature = (Get-Content -LiteralPath (Join-Path $folder "$installer.sig") -Raw).Trim()
        @{
            version = $versionText
            notes = $notes
            pub_date = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
            platforms = @{'windows-x86_64' = @{signature = $signature; url = "$releaseUrl/download/$tag/$updater"}}
        } | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $folder 'latest.json') -Encoding utf8NoBOM
    }

    Invoke-Checked node @('scripts/verify-update-signature.cjs', (Join-Path $folder $installer), $versionText)
    $manifestPath = Join-Path $folder 'latest.json'
    $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
    $platform = $manifest.platforms.'windows-x86_64'
    if ((Get-FileHash -LiteralPath (Join-Path $folder $installer)).Hash -ne (Get-FileHash -LiteralPath (Join-Path $folder $updater)).Hash) {
        throw 'The updater asset differs from the signed installer.'
    }
    if ($manifest.version -ne $versionText -or $platform.url -cne "$releaseUrl/download/$tag/$updater" -or
        $platform.signature -cne (Get-Content -LiteralPath (Join-Path $folder "$installer.sig") -Raw).Trim()) {
        throw 'The local manifest does not match the installer signature and version.'
    }
    if ((Get-FileHash CHANGELOG.md).Hash -ne (Get-FileHash (Join-Path $folder 'CHANGELOG.md')).Hash) { throw 'Local release changelog differs from the source.' }
    Invoke-Checked node @('scripts/package-windows.cjs', '--verify-zip', (Join-Path $folder $zip))

    if ($build) {
        Invoke-Checked git (@('add', '--') + $metadata)
        if (Invoke-Checked git @('diff', '--cached', '--name-only')) { Invoke-Checked git @('commit', '-m', "Release ShellX $versionText") }
        $committed = $true
        # The commit identifies a verified package even if tagging or promotion is interrupted.
        $head = Invoke-Checked git @('rev-parse', 'HEAD')
        $pendingFolder = Join-Path (Get-Location) "releases/.pending-$tag-$head"
        [IO.Directory]::Move($folder, $pendingFolder)
        $temporaryPackage = $null
    }
    if (!$resume) { Invoke-Checked git @('tag', '-a', $tag, '-m', "ShellX $versionText") }
    if ($build -or $recover) {
        Invoke-Checked node @('scripts/package-windows.cjs', '--finish-updater')
        $folder = $destination
        $manifestPath = Join-Path $folder 'latest.json'
    }
    Invoke-Checked git ($gitAuth + @('push', '--atomic', 'origin', 'refs/heads/main:refs/heads/main', "refs/tags/${tag}:refs/tags/${tag}"))
    $remote = @(Invoke-Checked git ($gitAuth + @('ls-remote', 'origin', 'refs/heads/main', "refs/tags/$tag^{}")))
    $expectedCommit = Invoke-Checked git @('rev-parse', 'HEAD')
    if (($remote | Where-Object { $_ -like "$expectedCommit`t*" }).Count -ne 2) { throw 'Source synchronization could not be verified.' }

    if ($draft) { Assert-Assets $draft $folder $files }
    else {
        $notesFile = New-TemporaryFile
        try {
            Set-Content -LiteralPath $notesFile.FullName -Value $notes -Encoding utf8NoBOM
            Invoke-Checked gh @('release', 'create', $tag, '--repo', $releaseRepo, '--target', 'main', '--draft', '--title', "ShellX $versionText", '--notes-file', $notesFile.FullName)
        } finally { Remove-Item -LiteralPath $notesFile.FullName }
    }
    $missing = @($files | Where-Object { $_ -notin $draft.assets.name } | ForEach-Object { Join-Path $folder $_ })
    if ($missing.Count) { Invoke-Checked gh (@('release', 'upload', $tag, '--repo', $releaseRepo) + $missing) }
    $ready = Get-Releases | Where-Object tag_name -eq $tag | Select-Object -First 1
    if (!$ready.draft -or $ready.assets.Count -ne $files.Count) { throw 'The release draft is incomplete.' }
    Assert-Assets $ready $folder $files
    $currentLatest = Invoke-Checked gh @('api', "repos/$releaseRepo/releases/latest", '--jq', '.tag_name')
    if ([version]$currentLatest.TrimStart('v') -ge $next) { throw 'An equal or newer public release appeared while preparing the draft.' }
    Invoke-Checked gh @('release', 'edit', $tag, '--repo', $releaseRepo, '--draft=false', '--latest')
    $live = Invoke-Checked gh @('api', "repos/$releaseRepo/releases/latest") | ConvertFrom-Json
    if ($live.tag_name -ne $tag -or $live.draft -or $live.prerelease -or $live.assets.Count -ne $files.Count) { throw 'The public release could not be verified.' }
    Assert-Assets $live $folder $files
    Test-PublicFeed $versionText $manifestPath
    Write-Output "Published $($live.html_url)"
} finally {
    if (!$committed -and $original.Count) {
        git restore --staged -- @metadata
        foreach ($file in $original.Keys) { [IO.File]::WriteAllBytes((Resolve-Path -LiteralPath $file), $original[$file]) }
    }
    if ($temporaryPackage -and (Test-Path -LiteralPath $temporaryPackage)) {
        Remove-Item -LiteralPath $temporaryPackage -Recurse -Force -ErrorAction Continue
    }
    if ($sessionToken) { Remove-Item Env:GH_TOKEN -ErrorAction SilentlyContinue }
    if ($lock) { $lock.Dispose() }
    Pop-Location
}
