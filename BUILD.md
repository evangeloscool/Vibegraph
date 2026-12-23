# Building Vibegraph

## Building the Windows setup wizard

Use 64-bit Python 3.12 and .NET Framework 4.8 on Windows. From the project root after installing dependencies, run the following in PowerShell.

~~~powershell
npm run tauri build -- --no-bundle
./scripts/build-setup.ps1
~~~

The wizard embeds the MSI and writes the installer to `outputs/submission/Vibegraph-0.2.0-Beta`. When shipping a new release, change the version and the product code, and add the old code to the earlier versions in `VibegraphSetup.cs`. Preserve the upgrade code.

## Rebuilding with modified rawler

The beta source archive includes the original library in third-party/rawler-0.8.0.crate (SHA-256 51cb9d46a5b34946878eb236d1180adec0806eee260738ce299517b083a232e8). See THIRD_PARTY_NOTICES.txt for the LGPL 2.1 text. You may modify Vibegraph for your own use and reverse engineer it to debug changes to the library.

With the Windows prerequisites above installed, extract the source ZIP and open PowerShell in its vibegraph folder. Run these commands to extract the library and select the local copy.

~~~powershell
tar -xf third-party/rawler-0.8.0.crate -C third-party
Add-Content src-tauri/Cargo.toml ([Environment]::NewLine + '[patch.crates-io]')
Add-Content src-tauri/Cargo.toml 'rawler = { path = "../third-party/rawler-0.8.0" }'
~~~

Edit third-party/rawler-0.8.0 as desired, retaining the compatible package version. Then rebuild and relink.

~~~powershell
npm ci
cargo tree --manifest-path src-tauri/Cargo.toml -i rawler
npm run tauri build -- --bundles nsis
~~~

Check that cargo tree shows the local library path. The rebuilt Windows installer appears in src-tauri/target/release/bundle/nsis.
