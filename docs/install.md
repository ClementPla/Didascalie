# Installing

## Installers

Prebuilt installers are attached to every release. Download the one for your
platform from the [Releases page](https://github.com/ClementPla/Didascalie/releases).

=== "Windows"

    Download the `.msi` or `.exe` installer and run it. The build is not
    code-signed, so Windows may warn that the publisher is unrecognised.

=== "macOS"

    Download the `.dmg` for your architecture (Apple Silicon or Intel) and drag
    the app to Applications. The build is not signed or notarised by Apple yet,
    so macOS quarantines it and refuses to open it the first time. Either remove
    it from quarantine from a terminal:

    ```bash
    xattr -dr com.apple.quarantine /Applications/Didascalie.app
    ```

    or try to open the app once, then go to **System Settings → Privacy &
    Security** and click **Open Anyway**.

=== "Linux"

    Download the `.AppImage` and make it executable, or the `.deb` if you are on a
    Debian-derived distribution. The `.deb` adds Didascalie to the app menu by
    itself. For the AppImage, see
    [Adding the AppImage to the Ubuntu app menu](#adding-the-appimage-to-the-ubuntu-app-menu).

Didascalie checks for new releases on start-up and can update itself in place.

### Adding the AppImage to the Ubuntu app menu

The easiest way is [Gear Lever](https://flathub.org/apps/it.mijorus.gearlever),
from Flathub: drag the AppImage onto it and confirm. It adds Didascalie
to the app menu with its icon, and needs no terminal.

Or, from a terminal, in the folder where you downloaded the AppImage:

```bash
mkdir -p ~/Applications ~/.local/share/applications ~/.local/share/icons
mv Didascalie_*_amd64.AppImage ~/Applications/Didascalie.AppImage
chmod +x ~/Applications/Didascalie.AppImage
curl -Lo ~/.local/share/icons/didascalie.png \
  https://raw.githubusercontent.com/ClementPla/Didascalie/main/src-tauri/icons/128x128@2x.png
printf '[Desktop Entry]\nType=Application\nName=Didascalie\nExec=%s %%U\nIcon=%s\nStartupWMClass=didascalie\n' \
  ~/Applications/Didascalie.AppImage ~/.local/share/icons/didascalie.png \
  > ~/.local/share/applications/didascalie.desktop
```

Didascalie then shows up in the search (Super key). Keep the file name
`Didascalie.AppImage`: updates replace it in place, so the shortcut keeps working.

If the AppImage does not start, install FUSE 2: `sudo apt install libfuse2t64`
(`libfuse2` on Ubuntu 22.04).

## Android tablets

Each release has an APK for Android tablets. See [Android tablets](android.md)
for installing it and for what works on a tablet.

## Optional: GPU training

By default, the segmentation head is trained on the CPU. This is slower but needs
nothing installed.

To train on an NVIDIA GPU you need the **CUDA Toolkit** in addition to the driver.

!!! warning "A driver on its own is not enough"
    The training backend compiles its kernels at runtime through NVRTC, which
    ships with the CUDA Toolkit. With only a driver installed, Didascalie finds no
    NVRTC and falls back to the CPU. Training then runs slowly and no error is
    shown.

    The **Segmentation head lab** page reports which device was selected. If
    it reads `CPU (burn ndarray)` while you expected a GPU, see
    [Troubleshooting](troubleshooting.md#gpu-training-falls-back-to-the-cpu).

Encoder inference is separate. It uses ONNX Runtime, which can run on CUDA, on
DirectML (Windows) or on the CPU. Its CUDA path also needs **cuDNN 9**.

## Building from source

**Requirements:** [Node.js and npm](https://nodejs.org/),
[Rust](https://www.rust-lang.org/tools/install), and the
[Angular CLI](https://angular.dev/tools/cli).

```bash
git clone https://github.com/ClementPla/Didascalie.git
cd Didascalie
npm install
npm run tauri dev      # run in development
npm run tauri build    # build installers into src-tauri/target/release/
```

Building with GPU support requires the CUDA Toolkit. To build without it:

```bash
cargo build --no-default-features
```
