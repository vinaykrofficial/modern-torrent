### ModernTorrent v1.0.1 — code-signed build

**What's new in this release**
- 🔏 The EXE is now **code-signed**: Publisher shows as **vinay** (O=ModernTorrent, OU=github.com/vinaykrofficial)
- 🏷 EXE version metadata now includes the project homepage: **https://github.com/vinaykrofficial/modern-torrent**
- No app behavior changes — same feature set as v1.0.0

#### Signature details
| Field | Value |
|---|---|
| Signed by | vinay |
| Organization | ModernTorrent |
| OU | github.com/vinaykrofficial |
| Algorithm | SHA-256 (RSA 3072) |
| Certificate type | Self-signed code-signing certificate |

> **Note:** This is a self-signed certificate, so Windows SmartScreen may still show an
> *"Unknown publisher"* warning on first run (SmartScreen reputation is separate from a valid
> signature). The signature guarantees the file is unmodified since the developer signed it —
> you can verify it in file Properties → Digital Signatures.

#### Run
1. Download `ModernTorrent-Portable-1.0.1.exe`
2. Double-click (click *More info → Run anyway* if SmartScreen appears)
3. Add a torrent via **＋ Add** or paste a magnet link
