# 第三方依賴 / Third-party dependencies

[LICENSE](LICENSE) 適用於 Cosmos Memory 自有程式碼。第三方軟體沿用各自的授權。公開來源的審查範圍見 [PUBLIC_FILES.txt](PUBLIC_FILES.txt)。介面與匯出範本使用專案內的 HTML、CSS、Canvas 與 WebGL 程式碼，並使用本機字型。原品牌圖稿由 [品牌說明](BRAND_POLICY.md) 獨立管理。

[LICENSE](LICENSE) applies to Cosmos Memory's original code. Third-party software retains its upstream license. [PUBLIC_FILES.txt](PUBLIC_FILES.txt) lists the reviewed source paths. The interface and export template use project HTML, CSS, Canvas, and WebGL code with local fonts. The [brand policy](BRAND_POLICY.md) covers the original artwork separately.

| 外部依賴 / External dependency | 用途 / Use | 上游授權與公告 / Upstream terms and notices |
| --- | --- | --- |
| Electron 45.0.0 | Desktop Only、Complete | [Electron license](https://github.com/electron/electron/blob/v45.0.0/LICENSE) · [Official release and Chromium notices in the macOS archive](https://github.com/electron/electron/releases/tag/v45.0.0) |
| Chromium 內含 FFmpeg / FFmpeg bundled with Chromium | Desktop Only、Complete | [FFmpeg licensing](https://ffmpeg.org/legal.html) · [Chromium FFmpeg source](https://chromium.googlesource.com/chromium/third_party/ffmpeg/) |
| CPython 3.12.9 | 產生包含 Runtime 的本機套件與來源 CI / Local package builds with a runtime and source CI | [Official release](https://www.python.org/downloads/release/python-3129/) · [CPython license](https://github.com/python/cpython/blob/v3.12.9/LICENSE) · [Incorporated software notices](https://github.com/python/cpython/blob/v3.12.9/Doc/license.rst) |
| 使用者自備 Python 3.12 及 SQLite FTS5 / User-provided Python 3.12 with SQLite FTS5 | 純來源 Skill 安裝與執行，適用所選 Runtime 的授權 / Source Skill setup and execution, under the selected runtime's terms | [Python licensing](https://docs.python.org/3.12/license.html) · [SQLite copyright](https://www.sqlite.org/copyright.html) |
| Node.js 24.14.1 | 來源測試 / Source tests | [Node.js license and notices](https://github.com/nodejs/node/blob/v24.14.1/LICENSE) |
| GitHub Actions | CI 下載並執行以 Git SHA 固定的三個 MIT Actions / CI retrieves three MIT-licensed actions pinned by Git SHA | [checkout](https://github.com/actions/checkout/blob/08c6903cd8c0fde910a37f88322edcfb5dd907a8/LICENSE) · [setup-python](https://github.com/actions/setup-python/blob/e797f83bcb11b83ae66e0230d6156d7c80228e7c/LICENSE) · [setup-node](https://github.com/actions/setup-node/blob/a0853c24544627f65ddf259abe73b1d18a591444/LICENSE) |
| NumPy、Sentence Transformers | 舊版選配向量功能或選配測試，由使用者自行安裝 / Optional legacy vector features or tests, installed separately | [NumPy license](https://numpy.org/doc/stable/license.html) · [Sentence Transformers license](https://github.com/huggingface/sentence-transformers/blob/main/LICENSE) |

Desktop 選配的 Ollama、llama.cpp 或 MLX 接入使用使用者提供的本機服務。選配模型及其權重也由使用者自行準備。模型與服務的權利依使用者選取的上游專案及版本。

Desktop's optional Ollama, llama.cpp, or MLX integrations use a user-provided local service. Users supply any optional models and their weights separately. The selected upstream projects and versions govern those services and models.

來源預覽不包含這些依賴的程式庫或安裝套件。macOS 本機建置的官方輸入以版本與 SHA-256 固定，並使用系統的命令列工具。本機套件會在 `THIRD_PARTY_NOTICES` 放置隨附元件的基本公告。二進位再散布仍需就成品核對完整授權、資料映射權利、適用的對應原始碼及簽章驗收。FFmpeg 與媒體編解碼權利適用於包含相關元件的成品。 [官方依賴鎖](release/dependencies.macos-arm64.json)

The source preview contains no library or installer from these dependencies. Local macOS builds pin official inputs by version and SHA-256 and use the system command-line tools. Local packages place baseline notices for bundled components in `THIRD_PARTY_NOTICES`. Binary redistribution requires a separate review of complete notices, data mapping rights, applicable corresponding-source obligations, and signing checks against the actual package. FFmpeg and media codec rights apply to packages containing those components. [Pinned official dependencies](release/dependencies.macos-arm64.json)

## R2 screenshots / R2 截圖

歷史 local.12 R2 的三張 PNG 截圖內嵌 Display P3 ICC 色彩設定檔，設定檔標示 Google Inc. 2016。下方保留對應 Skia 的授權與公告。畫面中的品牌標誌依品牌政策管理。 [Skia 色彩設定檔產生程式](https://skia.googlesource.com/skia/+/886e42fda11610a56dd1b22e8697e27f9d1e34f2/src/encode/SkICC.cpp) · [品牌政策](BRAND_POLICY.md)

The three historical local.12 R2 PNG screenshots embed a Display P3 ICC profile marked Google Inc. 2016. The corresponding Skia license and notice appear below. The brand policy applies to the marks visible in the recording. [Skia ICC profile generator](https://skia.googlesource.com/skia/+/886e42fda11610a56dd1b22e8697e27f9d1e34f2/src/encode/SkICC.cpp) · [Brand policy](BRAND_POLICY.md)

~~~text
Copyright (c) 2011 Google Inc. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:

  * Redistributions of source code must retain the above copyright
    notice, this list of conditions and the following disclaimer.

  * Redistributions in binary form must reproduce the above copyright
    notice, this list of conditions and the following disclaimer in
    the documentation and/or other materials provided with the
    distribution.

  * Neither the name of the copyright holder nor the names of its
    contributors may be used to endorse or promote products derived
    from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
"AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
~~~
