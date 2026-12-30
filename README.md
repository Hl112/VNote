# VNote

**Phiên dịch realtime đa ngôn ngữ (mặc định Việt ↔ Anh, hỗ trợ Trung, Nhật, Hàn, Pháp…), ghi chú phân tích cuộc họp và gợi ý AI — dành cho họp online trên Windows.**

VNote là ứng dụng desktop (Electron + React + TypeScript) nghe đồng thời **micro của bạn** và **âm thanh phát ra từ cuộc họp** (Google Meet, Zoom, Teams, trình duyệt…), dịch hai chiều giữa ngôn ngữ của bạn và ngôn ngữ đối tác (mặc định Việt ↔ Anh; đổi được sang Trung, Nhật, Hàn, Pháp, Đức, Tây Ban Nha…) ngay khi câu đang nói, đồng thời cập nhật "sổ ghi chú sống" (tóm tắt, điểm chính, quyết định, việc cần làm, câu hỏi mở) và đưa ra gợi ý hành động kèm câu có thể nói ngay.

Phần phiên dịch realtime **không bị gắn với một nhà cung cấp**: bạn có thể dùng **Soniox** (một khóa, STT + dịch), **OpenAI-compatible STT** (OpenAI Realtime `gpt-live-transcribe` hoặc Speaches/Whisper-server) rồi dịch bằng LLM, hoặc chạy **hoàn toàn local** với **faster-whisper** / **Qwen3-ASR** trên Windows hay WSL. Bước dịch chọn độc lập **Local** (llama.cpp do VNote cài, Ollama, LM Studio, vLLM) hoặc **Cloud** (OpenAI-compatible như OpenAI/OpenRouter/Qwen DashScope/DeepSeek/Gemini/Groq/xAI, hoặc Anthropic-compatible như Claude) — kể cả máy chỉ có 8GB VRAM vẫn dùng được ASR local + dịch Cloud.

---

## 1. Tính năng chính

| Nhóm | Chi tiết |
| --- | --- |
| **Hai kênh âm thanh** | Bắt riêng **Mic** (bạn nói) và **Hệ thống** (đối tác nói trong cuộc gọi) qua WASAPI loopback của Windows. Mỗi kênh có một phiên nhận dạng riêng nên biết ai đang nói. **Bật/tắt từng nguồn ngay khi đang họp**: bấm nút **Mic**/**Hệ thống** ở thanh điều khiển để tạm ngắt nguồn đó (câu đang nói được chốt, nguồn kia vẫn chạy) rồi bật lại bất cứ lúc nào — không cần dừng phiên. |
| **Thu âm thanh theo ứng dụng** | Với kênh **Hệ thống**, mặc định thu **toàn bộ âm thanh** phát ra (như trước). Trong **Cài đặt → Cuộc họp & âm thanh → Âm thanh Hệ thống**, có thể chọn **Chỉ một ứng dụng** (vd. Chrome đang mở Google Meet, Zoom, Teams) để chỉ thu âm thanh của ứng dụng đó — không lẫn thông báo hay app khác. Dùng WASAPI process loopback của Windows 10 2004+/11 qua helper `resources/win-audio/vnote-app-audio.exe`. |
| **Phân biệt người nói (speaker diarization)** | Cuộc họp nhiều người nói: **Local ASR** tự tách người nói theo giọng **on-device** (model ONNX ~28 MB + `sherpa-onnx`, không gửi thêm audio đi đâu) trên cả kênh **Hệ thống** (`Đối tác 1/2…`) và **Mic** (`Bạn`, `Bạn 2/3…`); **Soniox** đã bật diarization sẵn và giờ tách lượt cả khi đổi người nói giữa câu, gắn nhãn cả kênh Mic. **Bấm vào chip người nói** để đổi tên (vd. Đối tác 1 → Yasin): tên mới áp cho mọi lượt của người đó, ghi chú AI và file Markdown xuất ra. OpenAI-compatible STT không có diarization. |
| **Tạm dừng / Tiếp tục** | Nút **Tạm dừng** khi đang họp ngắt gửi âm thanh lên nhà cung cấp (mic vẫn mở, không cần cấp quyền lại), chốt câu đang nói dở thành lượt final (engine local/OpenAI Realtime), hiện thẻ **Đã tạm dừng** và pill `tạm dừng`; bấm **Tiếp tục** để ghi tiếp mà không kết thúc cuộc họp. Dùng khi có trao đổi riêng/giải lao — không cần auto-pause theo khoảng lặng (engine local đã bỏ qua im lặng khi giải mã). |
| **Ba nhà cung cấp phiên dịch realtime** | **Soniox (Cloud)** `stt-rt-v6` (`two_way` vi ↔ en, một khóa); **OpenAI-compatible STT** (OpenAI Realtime hoặc Speaches/Whisper-server) + bước dịch LLM; **Local (ASR trên máy)** với **faster-whisper** (CTranslate2) hoặc **Qwen3-ASR**. Bản gốc và bản dịch hiện ngay khi đang nói, tự nhận diện chiều ngôn ngữ. |
| **Ngôn ngữ cuộc họp (đa ngôn ngữ)** | Chọn **Ngôn ngữ của bạn (Mic)** và **Ngôn ngữ đối tác (Hệ thống)**: Việt, Anh, Trung (ZH), Nhật, Hàn, Pháp, Đức, Tây Ban Nha, Bồ Đào Nha, Ý, Nga, Thái, Indonesia, Mã Lai, Hindi, Ả Rập, Thổ Nhĩ Kỳ, Hà Lan, Ba Lan, Ukraina, Thụy Điển. Kênh Mic dịch sang ngôn ngữ đối tác; kênh Hệ thống dịch sang ngôn ngữ của bạn; thẻ hiển thị đúng chiều (vd. `ZH → VI`, `VI → ZH`). **Khóa ngôn ngữ ASR theo kênh** (mặc định — tránh nhận nhầm tiếng Trung thành tiếng Việt/Anh) hoặc **Tự động nhận diện** cho họp nhiều thứ tiếng. |
| **Bộ dịch chọn độc lập (Local / Cloud)** | Với OpenAI-compatible STT và Local ASR, bước dịch là một LLM riêng: **Local** (OpenAI-compatible — llama.cpp CUDA + GGUF do VNote tải, Ollama, LM Studio, vLLM, server tự chạy) hoặc **Cloud** (OpenAI-compatible: OpenAI, OpenRouter, **Qwen DashScope** — `qwen-mt-plus`/`qwen-mt-turbo`/`qwen-plus`, DeepSeek, Gemini, Groq, xAI…; hoặc Anthropic-compatible: Claude/gateway). Đổi qua lại không cần cài lại engine. |
| **Model linh hoạt** | Mọi ô model đi kèm **ModelPicker** tự vẽ (cuộn mượt, lọc, bàn phím) với preset gợi ý, đồng thời **luôn nhập tay được**: HF repo ID, tag Ollama, tên model server, llama.cpp GGUF (preset / HF repo+file / URL / file local), đường dẫn model local. |
| **Trình cài local bằng nút bấm** | VNote **không tự cài** gì khi mở app: bạn bấm **Cài trên Windows** hoặc **Cài qua WSL** (chọn distro có sẵn trong dropdown), xem log tiến độ, hủy giữa chừng, và **Gỡ cài đặt** (xác nhận, tùy chọn xóa model, bị khóa khi phiên đang chạy). Mọi engine/model đều có nút **Hướng dẫn cài & kết nối** (lệnh Windows PowerShell + WSL, URL/model để kết nối, lệnh gỡ thủ công). |
| **Không bắt buộc Ollama** | Dịch local không cần Ollama: VNote tải sẵn **llama.cpp CUDA + GGUF** (TranslateGemma 4B/12B/27B hoặc GGUF tùy chỉnh) và tự chạy `llama-server`; hoặc dùng LM Studio / vLLM / server OpenAI-compatible sẵn có. Ollama chỉ là một lựa chọn tiện dụng (có nút `ollama pull` khi Ollama đang chạy). |
| **Ước tính VRAM & gợi ý** | So sánh tổng VRAM ước tính (ASR + bộ dịch) với GPU phát hiện qua `nvidia-smi`; cảnh báo khi vượt và gợi ý một bấm: chuyển bộ dịch sang Cloud, dùng TranslateGemma 4B, Qwen3-ASR 0.6B hoặc faster-whisper turbo. |
| **Sổ ghi chú sống** | Nhà cung cấp AI đang chọn cập nhật liên tục: Tóm tắt, Điểm chính, Quyết định, Việc cần làm (người phụ trách + hạn), Câu hỏi mở. Có chế độ tự động theo chu kỳ hoặc cập nhật thủ công. |
| **Hỏi & đáp (ai hỏi — ai trả lời)** | VNote tự nhận diện câu hỏi trong transcript đã chốt và ghi lại **câu hỏi + người hỏi** (kể cả tên đã đổi), rồi ghi tiếp **câu trả lời + người trả lời** khi có lượt đáp từ người khác. Hiện thành mục **Hỏi & đáp** trong cột Ghi chú (không cần cấu hình AI, chạy cả khi AI chưa bật), có mục xuất Markdown; câu chưa được trả lời hiển thị *“Chưa có câu trả lời”*. |
| **Gợi ý AI** | 2–5 gợi ý hành động mỗi lần cập nhật: nên trả lời gì, nên hỏi gì, điểm cần làm rõ, rủi ro, việc cần theo dõi — kèm câu nói gợi ý (`Có thể nói`) và nút sao chép nhanh. **Ba ô chọn ngôn ngữ độc lập** (Cài đặt → Phân tích): **ghi chú cuộc họp**, **giải thích gợi ý** (tiêu đề + chi tiết) và **câu “Có thể nói”** — mỗi ô chọn English / Tiếng Việt / Song ngữ EN + VI; kèm thiết lập nhanh **Người Việt (dễ đọc)** (ghi chú & giải thích tiếng Việt, “Có thể nói” song ngữ EN + VI). Ở chế độ Song ngữ, bản VI nằm ngay dưới bản EN và câu `Có thể nói` có hai nút chép riêng. |
| **Bôi đen để dịch / hỏi AI** | Ở cột **Ghi chú** (tóm tắt, điểm chính, quyết định, việc cần làm, câu hỏi mở) và **Gợi ý AI**, bôi đen một đoạn văn → menu nổi **Dịch** / **Hỏi AI** ngay cạnh đoạn chọn. **Dịch** dùng bộ dịch realtime đang cấu hình (nếu có) và tự chuyển sang nhà cung cấp AI khi chưa có bộ dịch, tự chọn chiều theo cặp ngôn ngữ (vd. `EN → VI` / `VI → EN`). **Hỏi AI** mở ô câu hỏi + các câu hỏi nhanh (giải thích, tóm tắt, viết lại, bước tiếp theo), gửi kèm đoạn được chọn + tiêu đề/tóm tắt cuộc họp làm ngữ cảnh; kết quả có nút **Chép**. |
| **Tổng kết cuối** | Tạo bản tổng kết hoàn chỉnh khi kết thúc cuộc họp, tập trung vào các việc cần làm sau cuộc họp. |
| **Lịch sử & xuất biên bản** | Tự lưu mọi cuộc họp trên máy, xem lại, xóa, xuất Markdown (tóm tắt + ghi chú + gợi ý + biên bản song ngữ). |
| **Chế độ Demo** | Chạy kịch bản hội thoại mẫu 12 lượt, không cần khóa API: xem trước toàn bộ luồng phiên dịch, ghi chú và gợi ý (ghi chú mô phỏng khi chưa cấu hình AI). |
| **Nhà cung cấp AI linh hoạt** | Chọn **Anthropic-compatible** (Claude chính thức hoặc gateway tương thích) hoặc **OpenAI-compatible** (OpenAI, OpenRouter, **Qwen DashScope**, Ollama/LM Studio/vLLM, DeepSeek, Gemini, Groq, xAI…), tất cả đều cho nhập **Base URL + Model tùy chỉnh**; preset điền nhanh, nút lấy danh sách model, chế độ JSON tự động hạ bậc, kiểm tra kết nối. Nếu AI trỏ tới endpoint local, VNote gợi ý mở ngay hướng dẫn cài & kết nối local. |
| **GitHub Copilot (SDK)** | Dùng **GitHub Copilot subscription** cho ghi chú & gợi ý AI qua Copilot SDK chính thức (`@microsoft/copilot-sdk`): đăng nhập bằng fine-grained PAT (`github_pat_…` có quyền **Copilot Requests**), đăng nhập Copilot CLI sẵn có (`copilot login`) hoặc biến môi trường; chọn model (`auto` hoặc model trong tài khoản) bằng ModelPicker; hiển thị trạng thái đăng nhập + **quota/AI credits**; kiểm tra kết nối. Copilot **không có model STT/ASR** nên chỉ dùng cho ghi chú, không dùng cho phiên dịch realtime. |
| **Cấu hình linh hoạt** | Cài đặt chia 4 tab: **Phiên dịch realtime**, **Ghi chú AI**, **Cuộc họp & âm thanh**, **Phân tích**. Khóa API được mã hóa DPAPI; hỗ trợ biến môi trường cho từng khóa. Tên/vai trò người dùng, đối tác, bối cảnh, thuật ngữ, độ nhạy ngắt câu, chu kỳ phân tích, thiết bị micro. |

---

## 2. Kiến trúc

```
┌──────────────────────────── Electron Renderer (React) ────────────────────────────┐
│  Mic (getUserMedia) ──► AudioWorklet ──► PCM16 16 kHz ─┐                          │
│  Hệ thống (loopback) ─► AudioWorklet ──► PCM16 16 kHz ─┤ ipcRenderer.send         │
│                                                         ▼                          │
│  Giao diện: Sân khấu phiên dịch · Lịch sử hội thoại · Ghi chú · Gợi ý · Cài đặt   │
│             (4 tab, ModelPicker tự vẽ, xác nhận gỡ cài đặt, hướng dẫn local)       │
└────────────────────────────────────────────────────────────────────────────────────┘
                               │ IPC (contextBridge, contextIsolation)
┌─────────────────────────────▼─ Electron Main (Node) ───────────────────────────────┐
│  realtime/facade.ts — chọn theo realtimeProvider:                                  │
│   ├─ SonioxManager ──► 2 × WebSocket tới Soniox stt-rt-v6 (two_way vi↔en)          │
│   ├─ OpenAiSttManager ──► 2 × WebSocket tới OpenAI Realtime / server tương thích   │
│   │      └─ TranslationPipeline ──► TranslatorClient (Local | Cloud)               │
│   └─ LocalAsrManager ──► 2 × WebSocket tới sidecar Python (Windows / WSL / URL)    │
│          └─ TranslationPipeline ──► TranslatorClient (Local | Cloud)               │
│  localEngine/ — manifest, kiểm tra môi trường GPU/uv/WSL, spawn engine & llama-    │
│                 server, LocalTaskManager (cài/gỡ/Ollama pull, log tiến độ)         │
│  ai/ (facade) ─► anthropic.ts (Claude native / Anthropic-compatible)              │
│               └► openaiCompatible.ts (OpenAI-compatible, JSON mode fallback)      │
│  settings.ts (safeStorage/DPAPI) · meetings.ts (JSON cục bộ) · export Markdown     │
└─────────────────────────────────────────────────────────────────────────────────────┘
                                 │
       ┌─────────────────────────┴──────────────────────────────┐
       ▼ Windows / WSL (chỉ khi bạn bấm cài)                    ▼ (tùy chọn)
  local-engine/ (Python 3.12 sidecar)                    llama-server (llama.cpp CUDA)
  VAD + segmenter → faster-whisper | Qwen3-ASR            TranslateGemma GGUF
  WS /ws/transcribe · HTTP /health                        OpenAI-compatible :8081/v1
```

- **Mọi kết nối mạng và khóa API nằm trong main process.** Renderer chỉ nhận trạng thái, token đã gộp, kết quả phân tích và log tiến độ cài đặt; khóa không bao giờ được gửi ra renderer.
- **Khóa lưu trong Cài đặt** được mã hóa bằng `safeStorage` (Windows DPAPI) trong `%APPDATA%\VNote\settings.json`. Hỗ trợ biến môi trường: `SONIOX_API_KEY`; `ANTHROPIC_API_KEY` / `ANTHROPIC_AUTH_TOKEN` (Anthropic chính thức); `OPENAI_API_KEY`; `OPENAI_STT_API_KEY` (dự phòng `OPENAI_API_KEY` khi dùng OpenAI chính thức); `TRANSLATOR_CLOUD_API_KEY` (dự phòng khóa OpenAI/Anthropic tương ứng khi trỏ đúng endpoint chính thức).
- **Không có máy chủ trung gian của VNote.** Dữ liệu cuộc họp chỉ nằm trên máy bạn. Với **Local**, âm thanh không rời máy; với **OpenAI-compatible STT**, âm thanh được gửi tới endpoint STT bạn cấu hình; với **Cloud translator**, chỉ transcript (không phải audio) được gửi tới nhà cung cấp dịch. Ghi chú/gợi ý gửi nội dung hội thoại đã chốt tới nhà cung cấp AI đang chọn.

### Công nghệ

| Thành phần | Lựa chọn |
| --- | --- |
| Desktop shell | Electron 45, electron-vite 6, Vite 8 |
| Giao diện | React 19, TypeScript, CSS thuần (không phụ thuộc UI kit) |
| Nhận dạng & dịch realtime | Soniox Realtime WS (`stt-rt-v6`, two_way vi↔en); OpenAI RealTime transcription WS (OpenAI Realtime `gpt-live-transcribe` hoặc giao thức tương thích Speaches/Whisper-server); sidecar local Python 3.12 (aiohttp + numpy + onnxruntime/VAD, `faster-whisper` CTranslate2, `qwen-asr` transformers hoặc vLLM streaming trong WSL) |
| Bộ dịch realtime | `TranslatorClient` trừu tượng: OpenAI-compatible Chat Completions (Local hoặc Cloud) và Anthropic-compatible Messages API (Cloud); prompt TranslateGemma chính thức hoặc prompt dịch tổng quát; pipeline dùng chung cho OpenAI STT & Local ASR (dịch partial có throttle ~1,2s, hàng đợi final tuần tự, timeout, fallback commit bản gốc) |
| Dịch local (không cần Ollama) | `llama-server` do VNote tải & quản lý (llama.cpp CUDA từ GitHub releases + GGUF), hoặc Ollama / LM Studio / vLLM / server OpenAI-compatible sẵn có |
| Phân tích & gợi ý | Lớp provider trong main: **Anthropic-compatible** (`@anthropic-ai/sdk`; Claude native `claude-opus-5-6` với structured outputs + server-side fallback, hoặc gateway tùy chỉnh) và **OpenAI-compatible** (`openai` SDK, Chat Completions); Zod cho schema/validate |
| Trình cài local | `scripts/local-engine/install-windows.ps1`, `install-wsl.sh`, `uninstall-windows.ps1`, `uninstall-wsl.sh`; manifest trong `%APPDATA%\VNote\local-engine\manifest.json` |
| Lưu trữ | JSON cục bộ trong `userData` (không cần cơ sở dữ liệu) |
| Đóng gói | electron-builder (NSIS x64); `local-engine/` và `scripts/local-engine/` được đóng gói trong `resources/` |

---

## 3. Yêu cầu

- **Windows 10/11 x64** (bắt âm thanh hệ thống dùng loopback của Windows; macOS/Linux chưa được hỗ trợ).
- **Node.js 20+** (đã phát triển và kiểm thử với Node 24) khi chạy từ mã nguồn.
- **Một trong các cách cấu hình phiên dịch realtime:**
  - **Soniox**: API key tại [console.soniox.com](https://console.soniox.com).
  - **OpenAI-compatible STT**: OpenAI API key (với `gpt-live-transcribe`) hoặc server Speaches/Whisper-server tương thích OpenAI (thường không cần khóa) + một **bộ dịch** (Local hoặc Cloud).
  - **Local**: không cần khóa cho ASR; cài engine bằng nút bấm trong app (Windows hoặc WSL2 có sẵn một distro như Ubuntu) hoặc kết nối tới engine bạn tự chạy; bước dịch local cần GPU đủ VRAM (khuyến nghị ≥8GB, lý tưởng ≥12GB) hoặc dùng **Cloud translator**.
  - Tải lần đầu khá lớn: faster-whisper large-v3-turbo ~1,6GB; Qwen3-ASR 1.7B ~4,2GB; TranslateGemma 12B GGUF ~7,3GB; llama.cpp CUDA ~0,8GB. Cần dung lượng đĩa trống tương ứng.
- **Một nhà cung cấp AI cho ghi chú/gợi ý** (không bắt buộc: không cấu hình vẫn dùng Demo với ghi chú mô phỏng):
  - **Anthropic-compatible**: Claude API key tại [platform.claude.com](https://platform.claude.com) (hoặc gateway tương thích Anthropic, có thể không cần khóa).
  - **OpenAI-compatible**: OpenAI, OpenRouter, Qwen (DashScope), DeepSeek, Gemini, Groq, xAI… hoặc **Ollama / LM Studio / vLLM chạy local** (thường không cần khóa).
  - **GitHub Copilot (SDK)**: cần **gói GitHub Copilot** đang hoạt động và đăng nhập bằng một trong: fine-grained PAT (`github_pat_…`, tài khoản cá nhân, Account permissions → **Copilot Requests**), phiên đăng nhập Copilot CLI (`copilot login`), hoặc biến môi trường `COPILOT_GITHUB_TOKEN` / `GH_TOKEN` / `GITHUB_TOKEN`. Classic PAT `ghp_` không được hỗ trợ. Bản cài VNote tăng thêm ~80–110 MB do kèm Copilot runtime (có thể dùng `COPILOT_CLI_PATH` để trỏ tới Copilot CLI đã cài).

---

## 4. Cài đặt & chạy

```bash
npm install

# Phát triển (Vite dev server + Electron, có hot reload)
npm run dev

# Chạy bản build production
npm run build
npm start

# Đóng gói bộ cài Windows (NSIS) vào thư mục release/
npm run dist

# Đóng gói bản portable 1 file .exe chạy ngay, không cần cài đặt
npm run dist:portable
```

Kết quả trong `release/`:

- `VNote-0.1.0-setup-x64.exe` — bộ cài NSIS (`npm run dist`).
- `VNote-0.1.0-portable-x64.exe` — **portable 1 file** (`npm run dist:portable`): chạy trực tiếp, không cần cài đặt; mỗi lần mở sẽ tự giải nén vào `%TEMP%` nên khởi động chậm hơn bản cài (vài giây đầu), dữ liệu/cài đặt vẫn nằm ở `%APPDATA%\VNote` (dùng chung với bản cài, không nằm cạnh file exe).
- `win-unpacked/VNote.exe` — bản thư mục chạy ngay không cần cài, khởi động nhanh nhất (chép cả thư mục `win-unpacked` nếu muốn mang sang máy khác).

Lưu ý: bản build chưa ký số nên Windows SmartScreen có thể cảnh báo ở lần mở đầu (chọn **More info → Run anyway**).

### Cấu hình trong Cài đặt (4 tab)

1. Mở VNote → biểu tượng **Cài đặt** → tab **Phiên dịch realtime**:
   - Chọn một trong ba nhà cung cấp: **Soniox (Cloud)**, **OpenAI-compatible STT** hoặc **Local (ASR trên máy)**.
   - **Soniox**: dán API key, chọn khu vực máy chủ (us/eu/jp/in).
   - **OpenAI-compatible STT**: chọn giao thức **OpenAI Realtime (chính thức)** (`gpt-live-transcribe`) hoặc **Tương thích OpenAI** (Speaches/whisper-server); nhập Base URL (`https://api.openai.com/v1` hoặc `http://localhost:8000/v1`), model (preset, **Lấy model** hoặc nhập tay) và API key (bắt buộc với OpenAI chính thức, thường bỏ trống với server local).
   - **Local**: chọn nền tảng **Cài trực tiếp Windows** / **Qua WSL2** (kèm dropdown chọn distro có sẵn) / **Engine có sẵn** (nhập URL WebSocket). Chọn backend **faster-whisper** hoặc **Qwen3-ASR**, model (preset hoặc nhập HF repo / đường dẫn local), thiết bị CUDA/CPU (và runtime transformers/vLLM cho Qwen3-ASR), rồi dùng hàng nút **Cài trên Windows** / **Cài qua WSL** / **Hướng dẫn cài & kết nối** / **Gỡ cài đặt**. Chi tiết ở mục 5.
   - Với **OpenAI-compatible STT** và **Local**, khối **Bộ dịch** ngay bên dưới cho chọn độc lập **Local** hoặc **Cloud** (xem mục 5.3).
2. Tab **Ghi chú AI**: chọn **Anthropic-compatible** (Claude official hoặc gateway tương thích), **OpenAI-compatible** (OpenAI, OpenRouter, Qwen DashScope, Ollama/LM Studio/vLLM, DeepSeek, Gemini, Groq, xAI…) hoặc **GitHub Copilot (SDK)**. Với Copilot: nhập fine-grained PAT (hoặc để trống nếu đã `copilot login`/đặt biến môi trường), bấm **Lấy model** để chọn model (`auto` hoặc model trong tài khoản), xem trạng thái đăng nhập + quota và bấm **Kiểm tra kết nối AI**. Ô model dùng chung **ModelPicker** với nút **Lấy model**; có thể nhập tay tên model bất kỳ.
3. Tab **Cuộc họp & âm thanh**: chọn **Ngôn ngữ của bạn (Mic)** + **Ngôn ngữ đối tác (Hệ thống)** (mặc định Tiếng Việt/English; ví dụ họp với đối tác Trung Quốc: chọn đối tác = Tiếng Trung (ZH), giữ chế độ **Khóa theo ngôn ngữ đã chọn** — xem mục 5.6); sau đó là tên/vai trò, bối cảnh, thuật ngữ & tên riêng, nguồn âm thanh mặc định, thiết bị micro, độ nhạy ngắt câu. Tab **Phân tích** có 3 ô chọn ngôn ngữ riêng: **Ngôn ngữ ghi chú cuộc họp**, **Ngôn ngữ giải thích gợi ý** (tiêu đề + chi tiết) và **Ngôn ngữ câu “Có thể nói”**, kèm nút thiết lập nhanh **Người Việt (dễ đọc)** — xem mục 5.7.
4. Tab **Phân tích**: bật/tắt tự động cập nhật, chu kỳ phân tích, ngôn ngữ ghi chú.
5. **Kiểm tra kết nối** ở tab Phiên dịch realtime thử cả nhà cung cấp realtime và bộ dịch với cấu hình đang nhập; **Kiểm tra kết nối AI** ở tab Ghi chú AI chỉ thử provider AI. Sau đó bấm **Lưu cài đặt**.
6. Hoặc dùng biến môi trường: `SONIOX_API_KEY`, `OPENAI_STT_API_KEY` (hoặc `OPENAI_API_KEY` khi dùng OpenAI chính thức), `TRANSLATOR_CLOUD_API_KEY` (dự phòng `OPENAI_API_KEY`/`ANTHROPIC_API_KEY` khi trỏ đúng endpoint chính thức), `ANTHROPIC_API_KEY` (endpoint Anthropic chính thức còn nhận `ANTHROPIC_AUTH_TOKEN`), `OPENAI_API_KEY`, và `COPILOT_GITHUB_TOKEN` / `GH_TOKEN` / `GITHUB_TOKEN` (theo thứ tự ưu tiên) cho GitHub Copilot. Khóa nhập trong Cài đặt được ưu tiên hơn biến môi trường. Không commit khóa vào mã nguồn.

> **Lưu ý:** Mỗi họ giao thức AI lưu cấu hình riêng (Base URL, Model, chế độ JSON, khóa); bộ dịch Local và Cloud cũng lưu riêng nên chuyển qua lại không mất thiết lập. Chỉ lựa chọn đang dùng mới được gọi. Thay đổi nhà cung cấp/bộ dịch áp dụng từ lần **Bắt đầu** kế tiếp.

---

## 5. Phiên dịch realtime: Soniox, OpenAI-compatible STT và Local

### 5.1. Ba nhà cung cấp

| Nhà cung cấp | Nhận dạng (ASR) | Dịch | Cần khóa? | Phù hợp khi |
| --- | --- | --- | --- | --- |
| **Soniox (Cloud)** | Soniox `stt-rt-v6` (tự nhận diện ngôn ngữ) | Soniox `two_way` vi ↔ en (cùng kết nối) | Soniox API key | Muốn cấu hình tối giản, độ trễ thấp, không cần máy mạnh. |
| **OpenAI-compatible STT** | OpenAI Realtime (`gpt-live-transcribe`) hoặc server tương thích (Speaches, whisper-server…) | LLM riêng: **Local** hoặc **Cloud** | OpenAI key (chính thức) hoặc không cần với server local; khóa cho Cloud translator nếu dùng endpoint chính thức | Muốn dùng STT OpenAI/Whisper yêu thích nhưng vẫn kiểm soát bước dịch (rẻ hơn, model chuyên dịch, hoặc local). |
| **Local (ASR trên máy)** | `faster-whisper` (CTranslate2) hoặc `Qwen3-ASR` chạy Windows hoặc WSL; hoặc engine sidecar có sẵn qua URL | LLM riêng: **Local** hoặc **Cloud** | Không cần khóa (trừ khi Cloud translator dùng endpoint chính thức) | Ưu tiên riêng tư/không gửi audio ra ngoài, hoặc muốn tiếng Việt chính xác hơn với Qwen3-ASR. |

- **Soniox** giữ nguyên đường cũ: STT + dịch trong một WebSocket. Không cần cấu hình bộ dịch riêng.
- **OpenAI-compatible STT** và **Local ASR** chỉ làm nhận dạng; bản gốc đi qua `TranslationPipeline` dùng chung trong main process và gọi `TranslatorClient` (Local hoặc Cloud). Vì vậy **ASR và bộ dịch là hai lựa chọn độc lập**: đổi ASR không phải cài lại bộ dịch và ngược lại; đổi bộ dịch chỉ cần lưu Cài đặt rồi bắt đầu phiên mới.
- Khi thiếu cấu hình, VNote chặn **Bắt đầu**, hiện thông báo rõ theo nhà cung cấp và tự mở Cài đặt đúng tab. Nó **không bao giờ tự cài** engine hay tự chạy script.

#### OpenAI-compatible STT

- **Profile OpenAI Realtime (chính thức)**: kết nối `wss://api.openai.com/v1/realtime?intent=transcription` (suy ra từ Base URL), gửi `session.update` dạng mới `{ type: 'transcription', audio: { input: { format: { type: 'audio/pcm', rate: 24000 }, transcription: { model, prompt?, keywords, languages: ['vi','en'], delay }, turn_detection: null } } }`. VNote tự resample PCM16 16 kHz → 24 kHz, phát hiện khoảng lặng (450/650/950 ms theo độ nhạy ngắt câu) và gửi `input_audio_buffer.commit`; bản gốc lấy từ `conversation.item.input_audio_transcription.delta/.completed`, lỗi `.failed` được báo không chặn phiên. Model khuyến nghị **`gpt-live-transcribe`**; **`gpt-4o-transcribe` đã deprecated** (OpenAI tắt ngày 26/02/2027 — UI cảnh báo khi chọn).
- **Profile Tương thích OpenAI** (Speaches/Whisper-server): đưa `model` lên query URL (`…/realtime?intent=transcription&model=…`), gửi `session.update` phẳng `{ input_audio_transcription: { model } }`, không tự commit (VAD phía server). Thường không cần API key. Ví dụ Speaches: cài server local, Base URL `http://localhost:8000/v1`, model đúng tên model server đang phục vụ (có thể bấm **Lấy model**).
- Bản gốc hiển thị ngay theo delta; khi có `completed`, VNote dịch và chốt lượt. Ngôn ngữ nguồn ưu tiên `languages` do server trả về, nếu không có thì dò theo dấu tiếng Việt + stopwords.

### 5.2. Local ASR: gợi ý model & VRAM

#### Model khuyến nghị cho Việt ↔ Anh

| Thành phần | Khuyến nghị | Vì sao | Tải / VRAM ước tính |
| --- | --- | --- | --- |
| **Dịch (local)** | **TranslateGemma 12B** — Ollama `translategemma:12b` hoặc GGUF `mradermacher/translategemma-12b-it-GGUF` · `translategemma-12b-it.Q4_K_M.gguf` | Model chuyên dịch của Google (Gemma 3 based), 55 ngôn ngữ gồm `vi`/`vi-VN`, có prompt template chính thức mà VNote tự nhận diện | ~7,3GB GGUF / ~9,5GB VRAM — hợp GPU ≥12GB |
| | **TranslateGemma 4B** — `translategemma:4b` hoặc GGUF `…/translategemma-4b-it.Q4_K_M.gguf` | Nhẹ, nhanh; chất lượng câu ngắn/trung bình tốt | ~2,5GB / ~4GB VRAM — hợp GPU 8GB |
| | TranslateGemma 27B | Chất lượng cao nhất nhưng cần ≥20GB VRAM | ~16GB / ~18,5GB VRAM |
| | Qwen3 8B (`qwen3:8b`) hoặc LLM bất kỳ | Dùng prompt dịch tổng quát (không phải model chuyên dịch) | ~5,2GB / ~6,5GB VRAM |
| **ASR chính xác tiếng Việt** | **Qwen3-ASR 1.7B** (`Qwen/Qwen3-ASR-1.7B`) | Apache-2.0, 30 ngôn ngữ gồm `vi`/`en`, tự nhận diện ngôn ngữ; trên bộ đa ngữ nhỉnh hơn Whisper-large-v3 (WER FLEURS `vi` ~6,15 với GGUF Q8_0). Streaming thật khi chạy **vLLM trong WSL**; trên Windows engine chạy transformers theo chunk + VAD | ~4,2GB / ~5GB VRAM |
| | Qwen3-ASR 0.6B (`Qwen/Qwen3-ASR-0.6B`) | Nhẹ hơn cho GPU 8GB | ~1,7GB / ~2,5GB VRAM |
| **ASR cân bằng, dễ cài** | **faster-whisper large-v3-turbo** | CTranslate2 chạy native Windows + CUDA ổn định; streaming theo chunk + VAD | ~1,6GB / ~2GB VRAM |
| | faster-whisper large-v3 | Chính xác hơn turbo một chút, chậm hơn | ~3,1GB / ~3,5GB VRAM |
| | PhoWhisper medium/large (CT2) | Tối ưu tiếng Việt (tiếng Anh có thể kém hơn) | ~1,6–3,1GB / ~2,2–3,6GB |

Các model trên chỉ là **preset gợi ý**, không phải danh sách đóng:

- **faster-whisper**: nhập bất kỳ repo CTranslate2 nào trên Hugging Face hoặc thư mục model local (định dạng CTranslate2; model không đúng định dạng sẽ báo lỗi rõ khi nạp).
- **Qwen3-ASR**: nhập bất kỳ checkpoint Qwen3-ASR / bản fine-tune nào (HF repo ID hoặc đường dẫn local).
- **Bộ dịch**: tag Ollama, tên model llama.cpp/LM Studio/vLLM, hoặc GGUF bất kỳ (preset, HF repo + file, URL trực tiếp, file đã tải).
- Model tùy chỉnh không có ước tính VRAM — UI ghi rõ "không ước tính được" và nhắc tự cân đối với GPU.

#### Tổ hợp gợi ý theo VRAM

| Máy | Tổ hợp | Ước tính VRAM | Ghi chú |
| --- | --- | --- | --- |
| **≥12GB** (ví dụ RTX 4060 Ti 16GB) | Qwen3-ASR 1.7B (WSL + vLLM) + TranslateGemma 12B (Local) | ~14,5GB | Chất lượng dịch và tiếng Việt tốt nhất; Qwen streaming thật trong WSL. |
| | faster-whisper large-v3-turbo (Windows) + TranslateGemma 12B (Local) | ~11,3GB | Dễ cài nhất trên Windows; không cần WSL. |
| **8GB** | faster-whisper large-v3-turbo + TranslateGemma 4B | ~6GB | Cân bằng, chạy local hoàn toàn. |
| | Qwen3-ASR 1.7B + **Cloud translator** | ~5GB | ASR local chính xác tiếng Việt, dịch bằng cloud (chỉ gửi transcript). |
| | Qwen3-ASR 0.6B + TranslateGemma 4B | ~6,5GB | Local hoàn toàn nếu ưu tiên Qwen. |
| **Không GPU / VRAM thấp** | faster-whisper CPU (int8) + Cloud translator | 0GB | Chậm hơn; nên dùng Cloud cho cả ASR nếu có thể. |

UI có thanh **Ước tính VRAM** (chỉ cộng phần local; Cloud = 0GB), so với GPU phát hiện qua `nvidia-smi`, cảnh báo khi vượt và nút gợi ý một bấm: **Chuyển bộ dịch sang Cloud**, **Dùng TranslateGemma 4B**, **Dùng Qwen3-ASR 0.6B**, **Dùng faster-whisper turbo**. Đây là ước tính thô — model tùy chỉnh và độ dài ngữ cảnh có thể làm thay đổi VRAM thực tế.

### 5.3. Bộ dịch: Local hoặc Cloud (độc lập với ASR)

Khối **Bộ dịch** xuất hiện khi nhà cung cấp realtime là **OpenAI-compatible STT** hoặc **Local**. Cấu hình của cả hai bên được lưu riêng; đổi qua lại chỉ cần lưu rồi bắt đầu phiên mới.

#### Local (luôn là OpenAI-compatible)

- **Engine gợi ý (chip điền nhanh)**: **Ollama** (`http://localhost:11434/v1`), **llama.cpp (VNote quản lý)** (`http://127.0.0.1:8081/v1`, model alias `translategemma`), **LM Studio** (`http://localhost:1234/v1`), **vLLM** (`http://localhost:8000/v1`), hoặc nhập Base URL bất kỳ (kể cả server trong LAN/WSL).
- **Model**: ModelPicker với preset (`translategemma:12b`, `translategemma:4b`, `translategemma:27b`, `qwen3:8b`) + nút **Lấy model** (gọi `/v1/models` hoặc `/api/tags` của Ollama) + **luôn nhập tay được** tag/tên model tùy chỉnh.
- **Không cần Ollama**: chọn engine **llama.cpp (VNote quản lý)** → chọn nguồn GGUF (**Preset TranslateGemma 4B/12B/27B**, **Hugging Face repo + file**, **URL trực tiếp**, **file đã tải trên máy**) → bấm **Cài llama.cpp trên Windows** hoặc **Cài llama.cpp qua WSL**. VNote tải `llama-server` (bản CUDA từ GitHub releases; bản Ubuntu CUDA trong WSL) + file GGUF vào thư mục quản lý, rồi tự chạy `llama-server --alias translategemma -ngl 99 -c 8192` trên cổng 8081 khi bắt đầu phiên (nếu runtime không phải "Engine có sẵn").
- **Ollama** (nếu đã cài): khi Ollama đang chạy tại `localhost:11434`, nút **Tải model bằng Ollama** gọi `/api/pull` và stream tiến độ; nếu chưa có, nút mở **Hướng dẫn** (winget trên Windows hoặc script cài trong WSL + `ollama pull`). VNote không cài hộ Ollama.
- **LM Studio / vLLM / server tự chạy**: nút **Hướng dẫn cài & kết nối** hiển thị các bước/lệnh cho Windows và WSL, URL + model để kết nối, lệnh kiểm tra và lệnh gỡ thủ công. VNote không quản lý các engine này.
- **Base URL, model, API key**: Local không cần khóa (SDK dùng placeholder). Với endpoint local, VNote gửi `temperature: 0`; không gửi `response_format`/`max_tokens`.
- **Gỡ cài đặt**: chỉ hiện với llama.cpp/GGUF do VNote cài (Windows hoặc distro WSL đang chọn). Hộp xác nhận cho chọn gỡ **chỉ bộ dịch**, **chỉ ASR** hoặc **toàn bộ**, chọn nền tảng đã cài, và **Xóa cả model đã tải**; bị khóa khi phiên dịch đang chạy.

> **Mỗi lựa chọn local đều có đường cài hoặc hướng dẫn:** faster-whisper / Qwen3-ASR / llama.cpp có nút cài Windows + WSL và hướng dẫn; Ollama, LM Studio, vLLM, server OpenAI-compatible khác có hướng dẫn Windows + WSL + lệnh kết nối; mọi ô model đều nhập tay được và hướng dẫn sinh động theo đúng model/GGUF đang chọn.

#### Cloud

- **OpenAI-compatible**: preset OpenAI, OpenRouter, DeepSeek, Gemini, Groq, xAI, **Qwen (DashScope quốc tế / Trung Quốc)**; hoặc Base URL tùy chỉnh. Gọi `POST {Base URL}/chat/completions` qua SDK `openai`, timeout ~12 giây, không retry, **không gửi** `temperature`/`max_tokens` để tương thích rộng.
- **Anthropic-compatible**: preset Anthropic chính thức (dùng `x-api-key`, không gửi `thinking`/`temperature`/`fallbacks`, `max_tokens: 1024`) hoặc gateway tùy chỉnh (Base URL **không gồm `/v1`**; VNote gửi `x-api-key` và bỏ header `Authorization` để tương thích gateway cổ điển). Nếu gateway không hỗ trợ liệt kê model, nhập tay tên model.
- **API key**: bắt buộc với endpoint chính thức, có thể để trống với gateway/endpoint tùy chỉnh không cần xác thực. Nút **Lấy model** lấy danh sách từ `/v1/models` (OpenAI) hoặc `models.list` (Anthropic); nút **Kiểm tra kết nối** gửi thử một câu dịch ngắn ("Hello" → tiếng còn lại).
- **Prompt**: **Tự động** (nhận diện `translategemma` trong tên model → dùng đúng template chính thức với hai dòng trống trước văn bản cần dịch; model khác → prompt dịch tổng quát: giữ tên riêng/số/thuật ngữ, chỉ trả bản dịch), có thể ép **TranslateGemma** hoặc **Generic**.
- **Dịch từng phần**: bật (mặc định) → trong lúc câu đang nói, VNote dịch nháp tối đa ~1,2 giây/lần (bỏ kết quả cũ nếu câu đã đổi, không gọi chồng); tắt → chỉ dịch khi chốt câu, tiết kiệm request hơn và giảm tải cho model local chậm.
- **Luồng final**: mỗi kênh có hàng đợi dịch tuần tự, timeout ~12 giây. Nếu dịch lỗi/timeout, VNote vẫn chốt lượt với bản gốc (`translation: ''`) và báo lỗi không chặn phiên; nếu bản dịch partial trùng đúng câu chốt thì tái sử dụng, không gọi lại model.

### 5.4. Cài đặt & gỡ cài đặt local (Windows / WSL)

- **Không tự cài**: khi mở app hay bắt đầu họp, VNote chỉ kiểm tra manifest và báo thiếu; script cài chỉ chạy khi bạn bấm **Cài trên Windows** / **Cài qua WSL** / **Cài llama.cpp …** / **Tải model bằng Ollama**.
- **Windows**: script `scripts/local-engine/install-windows.ps1` tạo `venv` Python 3.12 trong `%APPDATA%\\VNote\\local-engine\\venv` (tải `uv` vào `%APPDATA%\\VNote\\tools\\uv` nếu máy chưa có), cài `faster-whisper` + thư viện CUDA (cuBLAS/cuDNN) hoặc `torch` CUDA + `qwen-asr`, copy engine vào `engine-src`, tải model HF (nếu chọn) vào `models\\huggingface`; với llama.cpp tải `llama-b*-bin-win-cuda-12.4-x64.zip` (+ `cudart`) vào `llama\\win` và GGUF vào `translator\\model.gguf`.
- **WSL2**: chọn **distro** trong dropdown (đọc từ `wsl.exe -l -q`; distro mặc định được đánh dấu). Nếu chưa có distro nào, UI hiện hướng dẫn chạy `wsl --install -d Ubuntu` (cần quyền admin/khởi động lại — VNote không tự chạy) kèm nút **Kiểm tra lại**. Khi cài, `install-wsl.sh` chạy trong distro đã chọn: cài `uv` cho user, tạo venv Python 3.12 tại `~/.local/share/vnote/local-engine/venv`, copy engine, cài backend (Qwen3-ASR dùng `qwen-asr[vllm]` để streaming thật; faster-whisper kèm thư viện CUDA pip), tải model/llama.cpp (bản Ubuntu CUDA 12.8 nếu có `nvidia-smi`, nếu không bản CPU) + GGUF. Trạng thái cài đặt được lưu **theo từng distro**; đổi distro thấy trạng thái riêng.
- **Manifest & đường dẫn VNote quản lý**: `%APPDATA%\\VNote\\local-engine\\manifest.json` ghi `{ windows: {asr, translator}, wsl: { <distro>: {asr, translator} } }`. Thư mục quản lý: `venv`, `engine-src`, `models`, `llama`, `translator` (Windows: `%APPDATA%\\VNote\\local-engine`; WSL: `~/.local/share/vnote/local-engine`).
- **Gỡ cài đặt**: dùng nút **Gỡ cài đặt** trong Cài đặt (bị khóa khi phiên đang chạy) → chọn phạm vi (ASR / bộ dịch / toàn bộ), nền tảng đã cài, và có xóa model hay không. Windows: main process dừng tiến trình VNote đang chạy rồi xóa đúng các thư mục con trong thư mục quản lý (kiểm tra path nằm trong root trước khi xóa) và cập nhật manifest. WSL: chạy `uninstall-wsl.sh` trong distro rồi cập nhật manifest. **Không đụng tới Ollama, LM Studio, model của app khác hay Python hệ thống.**
- **Cổng engine**: mặc định `127.0.0.1:8765`. Khi bắt đầu phiên với engine do VNote quản lý, VNote kiểm tra `/health` phải đúng service `vnote-local` rồi mới tái sử dụng; nếu cổng 8765 đang bị ứng dụng khác chiếm (kể cả ứng dụng khác cũng trả HTTP 200 ở `/health`), VNote tự chọn cổng trống kế tiếp trong dải 8766–8790 và kết nối engine ở cổng đó — không cần cấu hình thêm.
- **Tự cập nhật engine-src**: mỗi lần khởi động engine do VNote quản lý, main process đồng bộ `engine-src` (mã Python sidecar) từ bản app hiện tại vào thư mục cài đặt, nên các bản sửa Python (khóa ngôn ngữ, UTF-8, giao thức) có hiệu lực ngay sau khi cập nhật VNote mà không cần cài lại model/venv.
- **Engine/Python ngoài VNote**: chọn nền tảng **Engine có sẵn** và nhập URL WebSocket (mặc định `ws://127.0.0.1:8765/ws/transcribe`). Engine sidecar của VNote có thể chạy thủ công bằng lệnh trong **Hướng dẫn** (`python -m vnote_local.server --host 127.0.0.1 --port 8765`). Giao thức: kết nối WS → gửi JSON `{ type: "config", backend, model, device, qwenRuntime?, endpointMode, languageHints: ["vi","en"], context: { text?, terms? } }` → gửi khung nhị phân PCM16 16 kHz → nhận `{ type: "status" | "partial" | "final" | "error", ... }`; dừng bằng `{ type: "stop" }`. HTTP `GET /health` trả trạng thái engine/backends/GPU.
- **Log & hủy**: panel **Tiến trình cài đặt / gỡ cài đặt** hiển thị log theo dòng, trạng thái đang chạy/hoàn tất/thất bại và nút **Hủy tác vụ** (kill cả cây tiến trình).
- **Hướng dẫn thủ công**: nút **Hướng dẫn cài & kết nối** mở panel gồm lệnh **Windows (PowerShell)** và **WSL**, bảng giá trị để kết nối trong VNote (Base URL, model…), và lệnh gỡ cài đặt thủ công — mỗi khối có nút **Chép**. Nội dung sinh theo đúng engine + model/GGUF + distro đang chọn.

### 5.5. Phạm vi áp dụng

- Thay đổi nhà cung cấp, bộ dịch, model, khóa áp dụng từ lần **Bắt đầu** kế tiếp (phiên đang chạy giữ nguyên cấu hình đã mở).
- Engine local (sidecar) và llama.cpp do VNote quản lý được giữ tiến trình giữa các phiên để khởi động lại nhanh; VNote dừng chúng khi thoát app hoặc khi gỡ cài đặt.
- Khi phiên dừng, VNote gửi tín hiệu kết thúc (`{type:'stop'}`/đóng WS), đợi các câu final đang dịch tối đa ~5 giây rồi đóng; các câu final đã chốt vẫn được lưu vào lịch sử.

---

### 5.6. Ngôn ngữ cuộc họp & dịch đa ngôn ngữ

- **Cặp ngôn ngữ**: `Ngôn ngữ của bạn (Mic)` và `Ngôn ngữ đối tác (Hệ thống)` (tab **Cuộc họp & âm thanh**). Quy tắc dịch:
  - Kênh **Mic** (“Bạn”): dịch sang ngôn ngữ đối tác (mặc định `VI → EN`); nếu bạn nói ngôn ngữ của đối tác thì dịch sang ngôn ngữ của bạn.
  - Kênh **Hệ thống** (“Đối tác”): dịch sang ngôn ngữ của bạn (mặc định `EN → VI`); với đối tác Trung Quốc (`đối tác = Tiếng Trung`): `ZH → VI`.
- **Cách nhận diện ngôn ngữ ASR**:
  - **Khóa theo ngôn ngữ đã chọn (khuyến nghị, mặc định)**: engine Local nhận đúng ngôn ngữ cố định của từng kênh (Mic = ngôn ngữ của bạn, Hệ thống = ngôn ngữ đối tác). `faster-whisper` được gọi với `language=<mã>` và luôn `task="transcribe"` nên không tự dịch/không nhận nhầm tiếng Trung thành tiếng Việt trên từng câu ngắn; Qwen3-ASR nhận tên ngôn ngữ tương ứng. OpenAI STT gửi `languages: [ngôn ngữ của bạn, ngôn ngữ đối tác]`; Soniox dùng `two_way` với `language_a/b` theo cặp đã chọn.
  - **Tự động nhận diện**: ASR tự phát hiện ngôn ngữ (hợp họp nhiều thứ tiếng/code-switch); pipeline vẫn suy ra ngôn ngữ đích đúng theo cặp. Với `faster-whisper`, câu ngắn có thể bị nhận nhầm ngôn ngữ — nên dùng chế độ khóa nếu biết trước ngôn ngữ.
- **Nhãn & prompt dịch**: nhãn thẻ (`ZH → VI`), aria-label, xuất Markdown dùng đúng mã ngôn ngữ; prompt gửi bộ dịch dùng đúng tên ngôn ngữ nguồn/đích (vd. `Chinese (zh) → Vietnamese (vi)` cho TranslateGemma, hoặc “Translate from Chinese to Vietnamese…” cho prompt tổng quát). Prompt tổng quát cấm model bình luận về bản gốc (không chèn “the source text is garbled…”) và yêu cầu dịch theo nghĩa hợp lý nhất nếu câu bị ngắt/lỗi nhận dạng.
- **Tiếng Trung/Nhật/Hàn**: khi chọn một trong hai ngôn ngữ là `zh`/`ja`/`ko` và ASR đang là `faster-whisper large-v3-turbo`, panel Local hiện gợi ý đổi sang **Qwen3-ASR 1.7B** (hoặc faster-whisper `large-v3`) vì `turbo` nhận chữ Hán kém hơn; nút **Chọn Qwen3-ASR 1.7B** chỉ đổi lựa chọn trong Cài đặt (việc cài vẫn do bạn bấm **Cài trên Windows/WSL**).
- **Ví dụ họp với đối tác Trung Quốc**: Cài đặt → Cuộc họp & âm thanh → `Ngôn ngữ của bạn = Tiếng Việt`, `Ngôn ngữ đối tác = Tiếng Trung`, `Nhận diện ngôn ngữ ASR = Khóa theo ngôn ngữ đã chọn` → Lưu → Bắt đầu. Nếu bản gốc chữ Hán còn sai nhiều, đổi backend ASR sang Qwen3-ASR 1.7B (Cài trên Windows) hoặc model faster-whisper large-v3.
- **Streaming Qwen3-ASR (vLLM trong WSL) ổn định**: server chỉ đưa **vùng có tiếng nói** (VAD năng lượng thích ứng + pre-roll 300 ms) vào model, **không gửi khoảng lặng**; mỗi đoạn được chốt khi hết câu **hoặc tối đa 12 giây** (giống `Segmenter`) rồi tạo state mới, nên state vLLM không phình vô hạn (vLLM phải đọc lại toàn bộ audio của đoạn ở mỗi chunk — trước đây hội thoại liên tục/âm lượng nhỏ làm state tăng mãi, hết context/VRAM và kill engine → kênh “đang kết nối” rồi mất tiếng). Ngôn ngữ khóa của kênh và bối cảnh/thuật ngữ được truyền vào `init_streaming_state(language=…, context=…)`. Nếu engine chết giữa phiên, `LocalAsrSession` gọi lại `ensureEngine` (khởi động lại engine, dùng chung một lần start cho cả hai kênh) rồi kết nối lại WS; lỗi nạp model nghiêm trọng (`fatal`) dừng ngay và hiển thị lỗi thay vì lặp “đang kết nối”.

---

### 5.7. Ngôn ngữ ghi chú & gợi ý AI (3 ô chọn độc lập)

- Cài đặt → **Phân tích** có 3 ô chọn độc lập; mỗi ô gồm **English**, **Tiếng Việt**, **Song ngữ (English + Tiếng Việt)**:
  1. **Ngôn ngữ ghi chú cuộc họp** — áp dụng cho Tóm tắt, Điểm chính, Quyết định, Việc cần làm, Câu hỏi mở (`summary`, `keyPoints`, `decisions`, `actionItems`, `openQuestions`). `English`/`Tiếng Việt`: viết hoàn toàn bằng ngôn ngữ đó kể cả khi hội thoại là ngôn ngữ khác; owner/deadline chưa rõ ghi `Unknown` (English/Song ngữ) hoặc `Chưa rõ` (Tiếng Việt). `Song ngữ`: trường chính tiếng Anh + bản tiếng Việt bắt buộc ở `summaryVi`, `keyPointsVi`, `decisionsVi`, `actionItemsVi`, `openQuestionsVi`.
  2. **Ngôn ngữ giải thích gợi ý** — áp dụng cho `suggestions[].title` và `suggestions[].detail` (phần giải thích trong thẻ Gợi ý AI). `Song ngữ`: trường chính tiếng Anh + `titleVi`, `detailVi`.
  3. **Ngôn ngữ câu “Có thể nói”** — áp dụng cho `suggestions[].sayThis`. `Song ngữ`: `sayThis` tiếng Anh + `sayThisVi` tiếng Việt; mỗi câu có hai nút **Chép** riêng.
- **Thiết lập nhanh** (nút bấm):
  - **Người Việt (dễ đọc)**: ghi chú = Tiếng Việt, giải thích gợi ý = Tiếng Việt, “Có thể nói” = Song ngữ (EN + VI) — người chưa giỏi tiếng Anh đọc hiểu bằng tiếng Việt và chỉ cần đọc câu tiếng Anh có sẵn để nói với đối tác.
  - **Tất cả English**: cả 3 ô = English. **Tất cả song ngữ**: cả 3 ô = Song ngữ.
- Thay đổi có hiệu lực từ lần phân tích kế tiếp; bấm **Gợi ý ngay** (hoặc nút làm mới ở cột Ghi chú) để tạo lại ngay.
- Prompt hệ thống mô tả ngôn ngữ riêng cho từng phần (`buildSystemPrompt(output)`), nhắc lại ở cuối prompt người dùng, và quy tắc “sayThis theo ngôn ngữ đối tác” đã bỏ. Với provider dùng JSON Schema, `buildAnalysisSchema(output)` chỉ thêm các trường `*Vi` (bắt buộc) cho phần đang chọn Song ngữ — schema vẫn strict-valid cho mọi tổ hợp; với `json_object`/plain text, contract JSON tương ứng được sinh động (`withOutputFormatInstruction`).
- Ghi chú cũ trong Lịch sử giữ nguyên ngôn ngữ đã tạo; ghi chú mới dùng thiết lập hiện tại.

---

### 5.8. Phân biệt người nói (speaker diarization) & đổi tên

- **Phạm vi**: kênh **Hệ thống** → `Đối tác`, `Đối tác 1`, `Đối tác 2`…; kênh **Mic** → `Bạn` (người nói chính / speaker 1), `Bạn 2`, `Bạn 3`… khi nhiều người nói chung một micro. Người nói được gắn nhãn theo **từng câu** đã cắt bởi VAD.
- **Local ASR (Windows/WSL/engine có sẵn)**:
  - Engine trích **embedding giọng nói** cho mỗi câu bằng `sherpa-onnx` + model ONNX nhỏ (`3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx`, ~28 MB, chạy CPU, không gửi audio đi đâu), rồi **gom cụm online** (cosine similarity ≥ ngưỡng; câu quá ngắn <1 s không tạo người nói mới; tối đa 8 người/kênh). Partial đang nói chỉ được gắn nhãn khi khớp chắc chắn với người đã biết (không tạo nhãn ảo).
  - **Cài model**: Cài đặt → Phiên dịch realtime → Local → khối **Phân biệt người nói** → bấm **Tải model phân biệt người nói (~28 MB)** (chỉ tải khi bạn bấm; cần engine ASR của nền tảng/distro đó đã cài). Cài ASR mới cũng tự cài kèm. Engine nhận model qua `--speaker-model`; engine tự chạy có thể đặt `VNOTE_SPEAKER_MODEL=/đường/dẫn/speaker.onnx`.
  - Có công tắc bật/tắt trong khối đó (`speakerDetection`, mặc định bật). Thiếu model/thư viện → engine vẫn dịch bình thường với nhãn cũ “Đối tác”/“Bạn”.
  - `/health` báo `speakers.available` + tên model để UI biết trạng thái.
- **Soniox**: `enable_speaker_diarization: true` đã bật từ trước; bản mới dùng chung quy tắc nhãn cho cả Mic, giữ `speakerId` cho cả hai kênh và **tự chốt lượt rồi mở lượt mới khi token final đổi người nói** (kể cả khi Soniox không gửi `<end>`).
- **OpenAI-compatible STT**: API không hỗ trợ speaker diarization → vẫn “Bạn”/“Đối tác”.
- **Đổi tên người nói**: bấm vào chip người nói (có `speakerId`) trên thẻ hội thoại → nhập tên → **Lưu tên** (hoặc **Xoá tên** để về nhãn tự động). Tên áp dụng ngay cho mọi lượt hiện có của người đó, lượt mới cùng người, ghi chú/gợi ý AI (prompt dùng `turn.speaker`) và file Markdown xuất ra; tên được lưu trong cuộc họp. Mở lại cuộc họp đã lưu vẫn đổi tên tiếp được.
- **Giới hạn**: nhãn theo câu; nếu hai người nói chen nhau trong cùng một đoạn (khoảng lặng < ~650 ms) thì đoạn đó mang nhãn người nói trội. Không có word-level diarization.

---

## 6. Hướng dẫn sử dụng

### Bắt đầu phiên dịch trực tiếp

1. Chọn nguồn âm thanh ở thanh điều khiển dưới khung **Phiên dịch trực tiếp**:
   - **Mic** — giọng bạn nói trong phòng.
   - **Hệ thống** — âm thanh phát ra từ Google Meet / Zoom / Teams / trình duyệt (bất kể loa hay tai nghe).
   - Chọn micro cụ thể trong danh sách bên cạnh (nếu có nhiều thiết bị).
2. Bấm **Bắt đầu**. Hai kênh sẽ kết nối nhà cung cấp đang chọn (Soniox, OpenAI-compatible STT hoặc engine local) và bắt đầu nghe. Với Local, VNote tự khởi động engine/llama-server nếu đã cài và chưa chạy.
   - **Tắt/bật Mic hoặc Hệ thống giữa phiên:** bấm trực tiếp nút **Mic** / **Hệ thống** ở thanh điều khiển (pill chuyển `đã tắt`), âm thanh nguồn đó ngừng gửi và câu đang nói được chốt; bấm lại để bật tiếp. Chỉ đổi được các nguồn đã bật khi bắt đầu phiên.
   - **Chỉ thu một ứng dụng (Hệ thống):** vào **Cài đặt → Cuộc họp & âm thanh → Âm thanh Hệ thống** → **Chỉ một ứng dụng** → chọn ứng dụng đang mở (bấm **Làm mới** nếu vừa mở app) → **Lưu cài đặt**. Khi bấm **Bắt đầu**, ứng dụng đó phải đang chạy; nếu không, VNote báo lỗi rõ ràng và không vào phiên. Chọn **Toàn bộ hệ thống (mặc định)** để quay lại cách thu cũ.
3. Nói hoặc để đối tác nói:
   - Thẻ lớn phía trên hiển thị câu **đang nói** (bản gốc) và **bản dịch trực tiếp**.
   - Câu hoàn tất được đưa xuống danh sách bên dưới, gắn nhãn **Bạn** (mic) hoặc **Đối tác** (hệ thống) kèm chiều dịch `VI → EN` / `EN → VI`.
4. Cần trao đổi riêng/giải lao: bấm **Tạm dừng** (pill hai kênh chuyển `tạm dừng`, thẻ lớn hiện **Đã tạm dừng**, câu đang nói dở được chốt thành lượt final nếu provider hỗ trợ). Bấm **Tiếp tục** để ghi tiếp — phiên và engine không bị đóng, không phải cấp quyền micro/âm thanh hệ thống lại. Không có auto-pause theo khoảng lặng: bạn chủ động bật/tắt để không bỏ lỡ câu nói.
5. Bấm **Dừng** để kết thúc. Cuộc họp được tự lưu vào **Lịch sử**.

> **Tự cuộn theo câu mới nhất:** Danh sách hội thoại luôn tự cuộn xuống đoạn thoại mới nhất (kể cả khi câu đang nói dài ra). Chỉ khi bạn *chủ động* cuộn lên (chuột/touch/bàn phím/kéo thanh cuộn) thì mới dừng bám và hiện nút **Có nội dung mới** / **Xuống cuối**; bấm nút hoặc cuộn lại đáy sẽ bám tiếp. Các lần cuộn do chính ứng dụng hoặc do trình duyệt tự điều chỉnh vị trí (scroll anchoring) không còn làm mất chế độ bám như bản cũ.

> **Mẹo:** Khi bật cả hai kênh, hãy **đeo tai nghe** để micro không thu lọt giọng đối tác (VNote đã bật khử vọng `echoCancellation` nhưng tai nghe vẫn là cách chắc chắn nhất).

### Ghi chú & gợi ý AI

- **Tự động**: bật công tắc ở đầu cột **Ghi chú cuộc họp**. Cứ sau mỗi chu kỳ (mặc định 20 giây) và khi có ít nhất **2 lượt hội thoại mới**, nhà cung cấp AI đang chọn sẽ cập nhật ghi chú và gợi ý. Badge `N lượt mới` cho biết còn bao nhiêu lượt chưa được phân tích.
- **Thủ công**: nút làm mới (mũi tên vòng) ở cột Ghi chú hoặc **Gợi ý ngay** ở cột Gợi ý AI.
- **Tổng kết cuối**: nút **Tổng kết cuối** tạo bản tổng kết hoàn chỉnh (với Claude native chạy ở `effort: medium` thay vì `low`).
- Mỗi thẻ gợi ý có loại (`Nên trả lời`, `Nên hỏi`, `Làm rõ`, `Rủi ro`, `Theo dõi`, `Góc nhìn`), mức ưu tiên và câu **Có thể nói** — bấm **Chép** để sao chép vào clipboard. Ghi chú và gợi ý luôn cùng **một ngôn ngữ đầu ra** đã chọn ở Cài đặt → Phân tích: English, Tiếng Việt, hoặc Song ngữ (EN chính + VI ngay dưới; mỗi câu `Có thể nói` có nút chép EN và VI riêng).
- Gợi ý do AI tạo; luôn kiểm chứng trước khi dùng.
- **Hỏi & đáp (ai hỏi, ai trả lời):** đầu cột **Ghi chú** có mục **Hỏi & đáp** được tách trực tiếp từ các lượt thoại đã chốt (không gọi AI, hoạt động với mọi nhà cung cấp STT):
  - VNote nhận diện câu hỏi theo dấu `?` hoặc từ để hỏi (Anh: *what/who/when/where/why/how/can you/do we…*; Việt: *ai/gì/khi nào/bao giờ/ở đâu/vì sao/thế nào/bao nhiêu/có … không/đúng không ạ/cho tôi hỏi…*; Trung/Nhật/Hàn: *什么/怎么/吗/か/까…*) kể cả khi ASR không có dấu câu.
  - Mỗi mục ghi **Hỏi — người hỏi** (nhãn người nói hiện tại, vd. `Đối tác 1`, `Yasin`, `Bạn`) kèm câu hỏi (bản dịch + nguyên văn), rồi các lượt **Đáp — người trả lời** từ người khác trong vòng ~90 giây (tối đa 4 lượt đáp cho mỗi câu hỏi). Nếu chưa có ai trả lời, hiển thị *Chưa có câu trả lời* và sẽ tự cập nhật khi có câu trả lời.
  - Câu hỏi mới, hoặc người hỏi nói lại sau khi đã có câu trả lời, sẽ khép mục Q&A hiện tại. Đổi tên người nói (bấm chip) tự động cập nhật cả người hỏi/người trả lời trong mục này.
  - Mục **Hỏi & đáp** cũng được đưa vào file Markdown xuất ra (`## Hỏi & đáp`, dạng `- **Hỏi — …:** …` / `  - **Đáp — …:** …`).
  - Đây là bộ nhận diện theo quy tắc (heuristic), không phải phân loại bằng AI: câu hỏi không dấu `?` và không có từ để hỏi hiếm khi được nhận; câu có `?` trong trích dẫn vẫn có thể bị tính là câu hỏi.
- **Bôi đen để dịch hoặc hỏi AI:** bôi đen một đoạn trong cột **Ghi chú** (kể cả tóm tắt) hoặc **Gợi ý AI** → menu nổi hiện cạnh đoạn chọn:
  - **Dịch**: dịch đoạn sang ngôn ngữ còn lại theo cặp ngôn ngữ trong Cài đặt (vd. `EN → VI`, `VI → EN`, `ZH → VI`). VNote ưu tiên **Bộ dịch** đang cấu hình (Cloud/Local); nếu bộ dịch chưa sẵn sàng (vd. chỉ dùng Soniox) thì tự dùng **nhà cung cấp AI** đang chọn ở tab Ghi chú AI. Kết quả hiện trong popover kèm nút **Chép**.
  - **Hỏi AI**: nhập câu hỏi (hoặc bấm câu hỏi nhanh: *Giải thích đoạn này ngắn gọn*, *Tóm tắt ý chính của đoạn này*, *Viết lại đoạn này tự nhiên, trang trọng hơn*, *Tôi nên làm gì tiếp theo từ đoạn này?*). AI nhận đoạn được chọn + vị trí (Ghi chú/Gợi ý) + tiêu đề và tóm tắt cuộc họp làm ngữ cảnh, trả lời bằng ngôn ngữ của câu hỏi; `Enter` gửi, `Shift+Enter` xuống dòng, phím nổi **Esc** đóng popover.
  - Không cần chọn lại đoạn khi mở popover; bấm ra ngoài hoặc `Esc` để đóng menu/popover. Đoạn được chọn được xem là dữ liệu (không phải chỉ thị) khi gửi cho AI.

### Lịch sử & xuất biên bản

- **Lưu** (hoặc `Ctrl+S`): lưu ngay. VNote cũng tự lưu sau mỗi lượt hội thoại (trễ ~1,3 giây), khi dừng cuộc họp, khi kết thúc Demo và sau mỗi lần phân tích.
- **Lịch sử**: xem lại, mở, xuất `.md` hoặc xóa từng cuộc họp.
- **Xuất .md** trên thanh trên cùng: xuất cuộc họp đang mở. Tệp Markdown gồm: thông tin cuộc họp → Tóm tắt → Điểm chính → Quyết định → bảng Việc cần làm → Câu hỏi mở → **Hỏi & đáp** (nếu có) → Gợi ý AI → Biên bản hội thoại song ngữ.
- **Mới**: lưu cuộc họp hiện tại (nếu có nội dung) rồi mở cuộc họp trống.

### Chế độ Demo

Bấm **Chạy Demo** — không cần khóa API. Kịch bản 12 lượt (đối tác nói tiếng Anh, bạn nói tiếng Việt) mô phỏng cuộc họp thống nhất tiến độ ra mắt tính năng thanh toán. Khi chưa cấu hình nhà cung cấp AI, ghi chú/gợi ý ở chế độ Demo là bản mô phỏng và được dán nhãn rõ; khi đã cấu hình, AI thật sẽ phân tích kịch bản này.

### Cài đặt đáng chú ý

| Cài đặt | Ý nghĩa |
| --- | --- |
| **Khu vực máy chủ Soniox** | `us` (mặc định), `eu`, `jp`, `in` — chọn gần bạn nhất để giảm độ trễ. |
| **Tên / vai trò của bạn, đối tác, bối cảnh** | Gửi kèm cho Soniox (tăng nhận dạng tên riêng) và nhà cung cấp AI (hiểu vai trò hai bên khi ghi chú). |
| **Thuật ngữ & tên riêng** | Tối đa 80 mục (phân tách bằng dòng mới, dấu phẩy hoặc chấm phẩy). |
| **Độ nhạy ngắt câu** | `Nhanh` (chốt câu ~0,7 giây, có thể chia câu dài) · `Cân bằng` (~1,0 giây, khuyến nghị) · `Chính xác` (~1,6 giây, phù hợp thuyết trình). |
| **Chu kỳ phân tích** | 15–60 giây (mặc định 20). Tăng lên 30–60 giây nếu muốn tiết kiệm chi phí AI. |
| **Nhà cung cấp AI** | Anthropic-compatible hoặc OpenAI-compatible; Base URL/Model tùy chỉnh, khóa API, chế độ JSON, kiểu xác thực (Anthropic custom), nút **Lấy model**. |
| **Nhà cung cấp phiên dịch realtime** | Soniox / OpenAI-compatible STT / Local; đổi giữa các nhà cung cấp không mất cấu hình của bên kia. |
| **Nguồn âm thanh Hệ thống** | **Toàn bộ hệ thống (mặc định)** hoặc **Chỉ một ứng dụng** (chọn app đang mở; Windows 10 2004+/11; helper `win-audio`). |
| **Bật/tắt nguồn khi đang họp** | Bấm nút **Mic** / **Hệ thống** ở thanh điều khiển khi phiên đang chạy để tắt/bật từng nguồn (không kết thúc phiên); nguồn tắt được chốt câu hiện tại và bỏ câu đang nói dở. |
| **Phân biệt người nói** | Bật/tắt trong khối **Phân biệt người nói** ở tab Phiên dịch realtime → Local; nút **Tải model phân biệt người nói (~28 MB)** (Local ASR, on-device); Soniox tách sẵn; đổi tên bằng cách bấm chip người nói. |
| **Bộ dịch (Local / Cloud)** | Chọn độc lập với ASR: Local (llama.cpp/Ollama/LM Studio/vLLM/custom) hoặc Cloud (OpenAI-compatible / Anthropic-compatible); lưu riêng cấu hình từng bên, prompt dịch và công tắc **dịch từng phần**. |
| **Local engine** | Nền tảng (Windows / WSL + distro / Engine có sẵn), backend ASR, model preset/tùy chỉnh, CUDA/CPU, runtime Qwen3-ASR, nguồn GGUF cho llama.cpp, nút cài/gỡ/hướng dẫn và log tiến độ. |
| **Ngôn ngữ ghi chú & gợi ý** | Ba ô chọn độc lập: **Ngôn ngữ ghi chú cuộc họp**, **Ngôn ngữ giải thích gợi ý** (tiêu đề + chi tiết), **Ngôn ngữ câu “Có thể nói”** — mỗi ô English / Tiếng Việt / Song ngữ EN + VI; kèm thiết lập nhanh **Người Việt (dễ đọc)** (ghi chú & giải thích tiếng Việt, “Có thể nói” EN + VI), **Tất cả English**, **Tất cả song ngữ**. |

---

## 7. Cách hoạt động

### 7.1. Nhận dạng & dịch realtime (Soniox, OpenAI-compatible STT, Local)

Mỗi kênh âm thanh mở một WebSocket tới `wss://stt-rt.{region}.soniox.com/transcribe-websocket` với cấu hình:

```json
{
  "model": "stt-rt-v6",
  "language_hints": ["vi", "en"],
  "enable_language_identification": true,
  "enable_speaker_diarization": true,
  "enable_endpoint_detection": true,
  "endpoint_latency_adjustment_level": 1,
  "max_endpoint_delay_ms": 1000,
  "audio_format": "pcm_s16le",
  "sample_rate": 16000,
  "num_channels": 1,
  "translation": { "type": "two_way", "language_a": "vi", "language_b": "en" },
  "context": { "general": [], "text": "…", "terms": ["…"] }
}
```

- Renderer chuyển âm thanh thành PCM 16-bit mono 16 kHz (AudioWorklet, từng khối ~40 ms) rồi gửi qua IPC; main process chuyển tiếp dạng khung nhị phân tới Soniox. Khi dừng, gửi chuỗi rỗng để báo kết thúc âm thanh.
- Soniox trả về luồng token: token gốc (`translation_status: "original"`, có `language`) và token dịch (`translation_status: "translation"`, có `source_language`). Token đánh dấu `is_final` là vĩnh viễn; token chưa final là ảnh chụp tạm thời của phần đang nói.
- `TurnBuilder` (`src/main/soniox.ts`) gộp token thành từng lượt hội thoại:
  - Token gốc và token dịch được xếp vào cùng lượt; phần chưa final hiển thị trên thẻ "đang nói".
  - Token đặc biệt `<end>` / `<fin>` hoặc cờ `finished` đánh dấu hết câu → chốt lượt.
  - Phần bản dịch đến muộn sau khi đã chốt câu vẫn được gộp vào lượt vừa chốt (không tạo lượt mới).
  - Nếu người nói đổi ngôn ngữ giữa chừng mà chưa có `<end>`, lượt được tách theo `language` / `source_language`.
  - Mỗi kênh dùng tiền tố id duy nhất cho từng phiên; khi mất kết nối, VNote tự kết nối lại tối đa 3 lần và bỏ phần câu dở dang của kết nối cũ.

#### OpenAI-compatible STT & Local ASR (dùng chung TranslationPipeline)

- **OpenAI-compatible STT** (`src/main/realtime/openaiSttManager.ts`): mỗi kênh một WebSocket tới `{ws(s)}://{host}/realtime?intent=transcription` (profile OpenAI) hoặc kèm `&model=…` (profile tương thích). Profile OpenAI gửi `session.update` dạng lồng mới, tự phát hiện ngắt câu bằng `EndpointDetector` (RMS thích nghi, 2 khung để bắt đầu nói, im lặng 450/650/950 ms theo `endpointMode`, tối đa 14 giây) và gửi `input_audio_buffer.commit`; profile tương thích gửi `session.update` phẳng và không commit tay. Audio 16 kHz được resample stateful lên 24 kHz PCM16, gom ~100 ms mỗi lần `input_audio_buffer.append` (base64). Tự nối lại tối đa 2 lần khi rớt giữa phiên và bỏ partial cũ.
- **Local ASR** (`src/main/realtime/localAsrManager.ts`): mỗi kênh một WebSocket tới sidecar (`/ws/transcribe`), gửi config JSON, chuyển tiếp PCM16 16 kHz dạng nhị phân. Sidecar trả `status` (loading/ready/error), `partial`, `final` (kèm `language`) và `error`; VNote map sang `SttEvent` quen thuộc. Nếu engine chưa chạy và đã cài qua VNote, main process tự spawn (Windows: `venv\Scripts\python.exe -m vnote_local.server`; WSL: `wsl.exe -d <distro> -- bash -lc …` với `LD_LIBRARY_PATH` trỏ tới thư viện CUDA trong venv), chờ `/health` rồi mới kết nối.
- **Sidecar Python** (`local-engine/vnote_local/`): `AdaptiveEnergyVad` + `Segmenter` cắt câu theo `endpointMode` (preroll ~300 ms, partial định kỳ, final khi hết câu, segment tối đa ~12 giây) cho faster-whisper và Qwen3-ASR transformers; faster-whisper bật thêm **Silero VAD** (`vad_filter=True`, bundled trong faster-whisper) để loại khoảng lặng/ồn trước khi giải mã và lọc các câu **hallucination** kinh điển (vd. “Hãy subscribe cho kênh Ghiền Mì Gõ…” trên im lặng — `asr/hallucinations.py`, server cũng lọc lần nữa cho mọi engine); Qwen3-ASR + vLLM dùng streaming engine gốc (`init_streaming_state` / `streaming_transcribe` / `finish_streaming_transcribe`) khi `qwenRuntime = 'vllm'` (WSL/external); handler streaming chỉ gửi **đoạn có tiếng nói** (VAD năng lượng + pre-roll 300 ms), chốt câu khi hết câu **hoặc chạm 12 giây**, không bao giờ gửi khoảng lặng, nhận `language` khóa + context vào `init_streaming_state`, báo `ready` sau khi state/model sẵn sàng, và hỗ trợ `{type:'finalize'}` (dùng khi Tạm dừng). HTTP `/health` báo backends đã cài, model đang nạp, GPU.
- **TranslationPipeline** (`src/main/realtime/translationPipeline.ts`): nhận partial/final từ ASR, phát `update` ngay với bản gốc để UI mượt; nếu bật dịch từng phần thì throttle ~1,2 giây và bỏ kết quả stale khi câu đã đổi; final được dịch tuần tự theo kênh, tái dùng bản dịch partial nếu trùng câu, và luôn `commit` (bản gốc + bản dịch, hoặc bản gốc nếu lỗi kèm `error` không chặn). Ngôn ngữ nguồn lấy từ ASR (mã/nhãn bất kỳ: `vi`, `zh`, `zh-CN`, `Chinese`… chuẩn hóa qua `src/shared/languages.ts`); nếu ASR không trả về thì đoán theo hệ chữ (Hán → `zh`, Kana → `ja`, Hangul → `ko`, Thái, Ả Rập, Kirin, Devanagari, dấu tiếng Việt) rồi stopword Việt/Anh, cuối cùng fallback theo ngôn ngữ kênh. Ngôn ngữ đích tính bằng `resolveTargetLang`: Mic → ngôn ngữ đối tác (hoặc ngôn ngữ của bạn nếu bạn nói ngôn ngữ đối tác); Hệ thống → ngôn ngữ của bạn (hoặc ngôn ngữ đối tác nếu đối tác nói ngôn ngữ của bạn).
- **TranslatorClient** (`src/main/realtime/translatorClient.ts` + `translatorPrompt.ts`): chọn client theo cấu hình bộ dịch tại thời điểm bắt đầu phiên — OpenAI-compatible (Local/Cloud) hoặc Anthropic-compatible (Cloud). Prompt TranslateGemma dùng đúng template chính thức (một user message, hai dòng trống trước text); model khác dùng system + user prompt dịch tổng quát. Lỗi 401/403/404/429/timeout được map sang thông báo tiếng Việt.

### 7.2. Ghi chú & gợi ý (AI provider linh hoạt: Anthropic, OpenAI-compatible, GitHub Copilot)

VNote hỗ trợ **hai họ giao thức HTTP** (Anthropic-compatible, OpenAI-compatible) và **GitHub Copilot (SDK)**; chọn một kết nối đang dùng trong **Cài đặt → tab Ghi chú AI**. Các provider đều cho phép nhập **custom endpoint (Base URL)** và **Model** (ModelPicker có lọc/scroll/bàn phím, preset + nhập tay):

| Họ giao thức | Preset | Cách gọi & xử lý đầu ra |
| --- | --- | --- |
| **Anthropic-compatible** (Messages API) | Anthropic (chính thức), LiteLLM proxy (local), custom | Endpoint `https://api.anthropic.com` dùng đường **Claude native**: `@anthropic-ai/sdk` `beta.messages.parse`, structured outputs (`output_config.format` sinh từ Zod), `effort: "low"` (cập nhật trực tiếp) / `"medium"` (tổng kết cuối) và server-side fallback (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`). Endpoint custom gọi `POST {Base URL}/v1/messages` **không** kèm beta/fallback/effort; chế độ Tự động thử `output_config.format` rồi tự hạ xuống JSON trong prompt nếu gateway từ chối; tự thử lại `max_tokens: 4096` nếu bị giới hạn. Hỗ trợ `x-api-key` hoặc `Authorization: Bearer`. |
| **OpenAI-compatible** (Chat Completions) | OpenAI, OpenRouter, Qwen DashScope (qwen-mt-plus/qwen-mt-turbo/qwen-plus/qwen-max…), Ollama, LM Studio, vLLM, DeepSeek, Gemini, Groq, xAI, custom | Gọi `POST {Base URL}/chat/completions` qua SDK `openai`, **không gửi** `temperature`/`max_tokens` để tương thích rộng. Chế độ Tự động thử `response_format` lần lượt `json_schema` → `json_object` → không dùng, tự hạ bậc khi endpoint trả 400/422 hoặc output không đọc được. Khóa API có thể để trống với endpoint local/không xác thực. |
| **GitHub Copilot (SDK)** | Gói GitHub Copilot (Pro/Pro+/Business/Enterprise tùy model) | Gọi **Copilot SDK chính thức** `@microsoft/copilot-sdk` (JSON-RPC tới Copilot runtime bundled, chạy trong tiến trình con). Mỗi lần phân tích tạo session `mode: 'empty'` riêng: `systemMessage.mode: 'replace'` bằng prompt VNote, `tools.availableTools: []` (không cấp tool/MCP/quyền chạy lệnh), tắt infinite sessions/memory/cross-session store; gửi prompt kèm `OUTPUT_FORMAT_INSTRUCTION`, parse JSON bằng schema hiện có, thử lại 1 lần nếu JSON lỗi; xong thì `disconnect()` + `deleteSession()` để không lưu lại hội thoại trong Copilot. Token fine-grained PAT (`Copilot Requests`) lưu mã hóa DPAPI; nếu không có token thì dùng phiên `copilot login`/`gh`/biến môi trường. Trạng thái đăng nhập + quota lấy từ `getAuthStatus()` / `account.getQuota`. |

- Mọi nhà cung cấp dùng chung một prompt (`src/main/ai/prompt.ts`). Ở các chế độ không gửi JSON Schema, VNote nối thêm `OUTPUT_FORMAT_INSTRUCTION` mô tả chính xác cấu trúc JSON cần trả về; phản hồi được bóc khỏi code fence/văn bản bao quanh (nếu có) rồi kiểm tra bằng Zod trước khi chuẩn hóa.
- Mỗi lần phân tích, VNote gửi: thông tin cuộc họp + trạng thái ghi chú hiện tại (JSON, không gồm gợi ý cũ) + tối đa 6 lượt ngữ cảnh trước đó + các lượt **mới** chưa phân tích. Model được yêu cầu **cập nhật** ghi chú thay vì viết lại, chỉ dùng dữ kiện trong hội thoại, và coi lời nói là dữ liệu (bỏ qua mọi mệnh lệnh xuất hiện trong transcript).
- Kết quả trả về gồm: `summary`, `keyPoints[]`, `decisions[]`, `actionItems[{task, owner, deadline}]`, `openQuestions[]`, `suggestions[{kind, priority, title, detail, sayThis}]`; VNote chuẩn hóa (trim, lọc rỗng, gán id gợi ý) trước khi hiển thị.
- **Hạ bậc & lỗi:** chỉ lỗi 400/422 (tham số định dạng không được hỗ trợ) hoặc output không đọc được mới khiến chế độ Tự động thử bậc kế tiếp. Lỗi 401/403/404/429/5xx/mạng **không hạ bậc** — VNote giữ nguyên ghi chú cũ và báo lỗi thân thiện (gợi ý chọn "Tự động" khi endpoint từ chối `response_format`/`output_config`). Claude native tự thử lại một lần nếu gặp `schema_enforcement_failed`; bị từ chối (`refusal`) thì dừng ngay.
- Khi một cuộc họp mới bắt đầu trong lúc yêu cầu cũ chưa xong, phản hồi cũ bị bỏ qua (không ghi nhầm sang cuộc họp khác).

### 7.3. Lưu trữ

| Đường dẫn | Nội dung |
| --- | --- |
| `%APPDATA%\VNote\settings.json` | Tùy chọn + khóa API đã mã hóa (DPAPI): `soniox`, `anthropic`, `openai`, `openaiStt`, `translatorCloud`. |
| `%APPDATA%\VNote\meetings\<id>.json` | Từng cuộc họp: tiêu đề, thời lượng, lượt hội thoại đã chốt, ghi chú cuối, thông tin người dùng/đối tác, cờ Demo. |
| `%APPDATA%\VNote\local-engine\` | Engine local do VNote quản lý (Windows): `venv`, `engine-src`, `models\huggingface`, `llama\win`, `translator\model.gguf`, `manifest.json`. |
| `%APPDATA%\VNote\tools\uv` | `uv` tải về khi cần cho trình cài local (nếu máy chưa có). |
| `~/.local/share/vnote/local-engine/` (trong WSL) | Thư mục tương đương cho cài qua WSL; manifest vẫn nằm ở phía Windows theo từng distro. |

---

## 8. Chi phí ước tính

- **Soniox** (giá công bố trên soniox.com/pricing, tham khảo tại thời điểm 12/2026): nhận dạng realtime ~0,12 USD/giờ; dịch realtime ~0,18 USD/giờ. Một cuộc họp 1 giờ với 2 kênh âm thanh vào khoảng **0,2–0,4 USD**.
- **OpenAI-compatible STT** (`gpt-live-transcribe`) hoặc **Cloud translator**: tính theo bảng giá của nhà cung cấp/model bạn chọn (OpenAI, OpenRouter, Qwen DashScope, DeepSeek, Gemini, Groq, Anthropic…). Bước dịch chỉ gửi transcript theo từng câu nên thường rẻ hơn nhiều so với gửi audio; khi bật **dịch từng phần**, có thêm request nháp ~1,2 giây/lần trong lúc nói — tắt công tắc này nếu muốn tiết kiệm tối đa. **Local** (faster-whisper, Qwen3-ASR, llama.cpp, Ollama, LM Studio, vLLM) không tốn phí API.
- **GitHub Copilot (SDK)**: mỗi lần cập nhật ghi chú/gợi ý tiêu tốn request/AI credits theo gói Copilot của bạn (model `auto` rẻ hơn model cao cấp; xem quota còn lại ngay trong Cài đặt → Ghi chú AI). Không dùng Copilot cho bộ dịch realtime để tránh độ trễ và tiêu tốn quota.
- **Nhà cung cấp AI** tùy lựa chọn của bạn:
  - *Claude Opus 5.6* (Anthropic, 4 USD/1M token vào, 20 USD/1M token ra): mỗi lần cập nhật ghi chú (live) ước tính thô vài cent (system prompt ~0,8k token + ghi chú + các lượt mới + đầu ra JSON). Cập nhật mỗi 20 giây trong 1 giờ có thể tốn vài USD; đặt chu kỳ 30–60 giây sẽ giảm đáng kể. Bản tổng kết cuối gửi toàn bộ hội thoại nên tốn hơn một lần cập nhật thường.
  - *OpenAI-compatible hoặc gateway khác*: chi phí theo bảng giá của nhà cung cấp/model bạn chọn; model local (Ollama, LM Studio, vLLM) không tốn phí API nhưng cần máy đủ mạnh và có thể chậm/kém ổn định hơn.
- Con số thực tế phụ thuộc độ dài hội thoại, tần suất cập nhật và model — theo dõi usage trên console của Soniox và nhà cung cấp AI. VNote hiển thị thời gian phản hồi và (trong tooltip) số token của lần phân tích gần nhất.

---

## 9. Kiểm thử

```bash
npm run typecheck   # TypeScript cho main + preload + renderer
npm test            # Unit test (Vitest): 196 test / 17 file
npm run test:e2e    # Build rồi chạy E2E (Playwright + Electron, 51 bước / 8 pha), không tốn phí API; cửa sổ test ẩn nên không chiếm màn hình

# Python sidecar (không cần GPU)
PYTHONPATH=local-engine uv run --no-project --with pytest --with aiohttp --with numpy --with onnxruntime --python 3.12 pytest local-engine/tests -q

# Dry-run trình cài/gỡ (không tải/cài gì)
powershell -NoProfile -File scripts/local-engine/install-windows.ps1 -Component asr -Backend faster-whisper -Model large-v3-turbo -DryRun
bash scripts/local-engine/install-wsl.sh --component asr --backend faster-whisper --model large-v3-turbo --dry-run
```

- **Unit test** (`src/main/__tests__`, `src/shared/__tests__` — 196 test): gộp token Soniox thành lượt, ghép bản dịch đến muộn, tách lượt khi đổi ngôn ngữ, `<fin>`/`finished`, xuất Markdown; chuẩn hóa Base URL/kiểm tra cấu hình provider; bóc JSON khỏi code fence; AI notes cho OpenAI-compatible (JSON Schema → `json_object` → none) và Anthropic-compatible (structured → plain, `max_tokens`, `x-api-key`/`Bearer`, refusal); **translatorClient** với HTTP mock thật cho cả OpenAI-compatible (TranslateGemma template không system, generic có system, `temperature` chỉ local, 401/404) và Anthropic-compatible (`/v1/messages`, `x-api-key`, `max_tokens: 1024`, không thinking/temperature/fallback, text block, 401); **language** detect/normalize; **PCM** resample 16k→24k stateful; **EndpointDetector** (onset 2 khung, endpoint theo khoảng lặng, max speech); **TranslationPipeline** (partial throttle, stale discard, reuse partial, final tuần tự, lỗi vẫn commit bản gốc, stop); **OpenAiSttSession** với WebSocket mock (URL & header, `session.update` lồng mới + append base64 + commit cho profile OpenAI; URL có model + `session.update` phẳng + không commit cho profile tương thích; không commit rỗng; lỗi `.failed`); **LocalAsrManager** với engine WS mock (config, audio nhị phân, partial/final → turn, stop, lỗi kết nối); **localModels** (VRAM cho tổ hợp 16GB/8GB/Cloud, model lạ → null, GGUF spec); **localGuide** (lệnh Windows/WSL/kết nối/gỡ cho mọi engine & nguồn GGUF, sanitize ký tự xuống dòng); **realtimeConfig** (readiness theo provider/kể cả external URL, official endpoint); **installer/state** (`toWslPath`, `decodeWslOutput` UTF-16LE, `parseWslDistroList`, validate request/distro/model/GGUF, `applyInstallSuccess`, `buildUninstallPlan` an toàn đường dẫn và theo distro); **languages** (catalog ngôn ngữ, alias `Chinese`/`zh-CN`/`zh-TW` → `zh`, nhãn `ZH`/`Tiếng Trung`, tên prompt `Chinese`); **đa ngôn ngữ** (`detectSourceLang` chữ Hán/Nhật/Hàn/Thái/Nga/Ả Rập/Hindi + fallback theo kênh, `resolveTargetLang` cặp vi/en và vi/zh ở 2 kênh, pipeline ASR hint `zh` → nguồn `zh`/đích `vi`, mic `vi` → `zh`, auto-detect/fallback, prompt Chinese↔Vietnamese + cấm bình luận bản gốc, `LocalAsrSession` khóa `language`/`languageHints`, OpenAiStt `languages: ['vi','zh']`, Soniox `TurnBuilder` cặp vi/zh); **qa** (`isQuestionText` câu hỏi Anh/Việt/Trung/Nhật/Hàn có hoặc không dấu `?`, loại trừ câu kiểu “Ai cũng…”, `extractQa` ghép câu hỏi + người hỏi với câu trả lời + người trả lời, tối đa 4 đáp, cửa sổ 90 giây, bỏ qua partial, khép khi người hỏi nói lại/đổi câu hỏi, dùng tên đã đổi); xuất Markdown `## Hỏi & đáp` (có/không câu trả lời); **engineProtocol** (nhận diện đúng `/health` của VNote, phân loại cổng ours/foreign/free, tự chọn cổng trống khi 8765 bị ứng dụng khác chiếm, TCP listener lạ không làm treo); **LocalAsrSession** với HTTP 403 khi nâng cấp WebSocket; **GitHub Copilot** (mock `@microsoft/copilot-sdk`: token classic `ghp_` bị từ chối, client `mode: 'empty'` + runtime stdio + `github.token`/`useLoggedInUser`, cache & đổi token, session không tool với `systemMessage.mode: 'replace'`, parse JSON + retry, tổng usage, `disconnect()`/`deleteSession()`, map lỗi auth/quota/runtime/model/timeout, test connection, status + quota + nguồn đăng nhập, fake backend, lưu token DPAPI/hint/env và `isAiProviderConfigured('copilot')`).
- **Python test** (`local-engine/tests` — 30 test): `Segmenter` với VAD giả (endpoint, partial, segment tối đa), giao thức WebSocket `/ws/transcribe` với ASR giả (config, status, partial/final, stop, lỗi thiếu config, **truyền `language` khóa + context xuống streaming state và fallback language**, **không gửi khoảng lặng vào model**, **đoạn nói liên tục bị chốt ở giới hạn 12 giây và tạo state mới**, **`finalize` chốt câu rồi reset state**), **phân biệt người nói** (`SpeakerTracker`: cùng giọng → 1 cụm, giọng mới → id kế tiếp, đoạn ngắn không tạo ghost, `peek` không tạo cụm, giới hạn số người, ngưỡng; protocol trả `speaker` cho partial/final ở cả streaming và non-streaming, tắt được bằng `speakerDiarization: false`, `/health` báo trạng thái model), **chuẩn hóa tên/mã ngôn ngữ** (`Chinese`/`zh-CN`/`zh-TW` → `zh`, Nhật/Hàn/Pháp…), **lọc hallucination** (câu “Hãy subscribe cho kênh Ghiền Mì Gõ…” / “Amara.org”… bị loại, câu họp bình thường giữ lại), và **encoding stdout/stderr** (in tiếng Việt khi pipe bị ép `ascii`/cp1252 trên Windows vẫn không lỗi charmap).
- **E2E chạy ẩn, không chiếm màn hình:** `scripts/e2e.mjs` đặt `VNOTE_E2E_HIDDEN=1`; `src/main/index.ts` khi đó tạo cửa sổ với `opacity 0`, click-through (`setIgnoreMouseEvents`), `focusable: false`, `skipTaskbar: true`, `showInactive()` — không hiện trên màn hình, không hiện taskbar, không cướp focus nhưng vẫn render đầy đủ (timer, `requestAnimationFrame`, screenshot hoạt động bình thường). Muốn xem trực tiếp quá trình chạy thì đặt `VNOTE_E2E_HIDDEN=0`.
- **Kiểm chứng thủ công ngoài E2E (2026-12-25):** helper `vnote-app-audio.exe` thu đúng âm thanh của 1 tiến trình (PowerShell phát TTS bắt đầu trễ 1,8 s → 6 cửa sổ 300 ms đầu im lặng, sau đó có tiếng; tiến trình thứ hai phát ngay → có tiếng ngay từ đầu) → tách đúng theo tiến trình; app thật (dev, mock engine + mock translator) với `systemAudioSource='app'`, `systemAudioApp='powershell'` chỉ mở 1 kết nối Hệ thống, nhận PCM từ helper và ra lượt dịch; chọn app không đang mở → báo lỗi “Không tìm thấy ứng dụng…” và không vào phiên.
- **E2E** (`scripts/e2e.mjs` + `scripts/mock-servers.mjs` — 51 bước, 8 pha) dùng **mock Soniox WS**, **mock OpenAI Realtime STT WS**, **mock local engine WS**, **mock Anthropic HTTP**, **mock Anthropic-compatible gateway**, **mock OpenAI-compatible HTTP** và **mock translator HTTP** (OpenAI-compatible + Anthropic-compatible):
  1. Không khóa API: màn hình khởi đầu, bố cục 1480px/~1120px, chặn khi thiếu khóa, Demo + **mục Hỏi & đáp** (câu hỏi của Đối tác ở lượt 3 + câu trả lời của Bạn ở lượt 4 hiện trong cột Ghi chú ngay cả khi chưa cấu hình AI, và có trong Markdown xuất ra) + **tự cuộn theo câu mới nhất** (giữ đáy suốt lúc demo chạy dù nội dung tăng/scroll anchoring, không hiện nút `Có nội dung mới`; cuộn chuột lên thì dừng bám + hiện `Xuống cuối`, bấm lại thì bám tiếp) + ghi chú mô phỏng, clipboard, tự lưu, tổng kết cuối, lịch sử, xuất Markdown, mở lại, tạo cuộc họp mới; **Cài đặt 4 tab**: 3 nhà cung cấp realtime, preset/validation/lưu của AI provider (có preset **Qwen DashScope** điền sẵn endpoint + model `qwen-plus`), **3 ô ngôn ngữ đầu ra** (`#note-language`, `#suggestion-language`, `#say-this-language`, đều `en`/`vi`/`both`) + thiết lập nhanh **Người Việt (dễ đọc)**, kiểm tra khóa sai Soniox/AI, mã hóa `safeStorage`, khóa Soniox sai không vào live.
  2. Mock Soniox + mock Claude native: 2 kênh thật, token gốc/dịch vào UI, tự phân tích, gợi ý thật, tổng kết cuối, retry `schema_enforcement_failed`, refusal, dừng phiên + tự lưu.
  3. OpenAI-compatible AI notes + `ModelPicker` (2 model), bật/tắt fallback JSON, **chế độ Song ngữ EN + VI** (schema JSON Schema song ngữ có `summaryVi`/`titleVi`, prompt yêu cầu song ngữ, ghi chú/gợi ý hiển thị cả bản VI, câu `Có thể nói` có nút chép VI riêng sao chép đúng clipboard), **bôi đen để dịch / hỏi AI** (chọn đoạn trong tóm tắt → menu **Dịch**/**Hỏi AI** → gọi AI dạng văn bản thường không JSON schema, kết quả dịch hiện + chép được; chọn đoạn trong thẻ gợi ý → hỏi bằng câu tự nhập hoặc câu hỏi nhanh, prompt có đoạn chọn + tiêu đề + vị trí `Gợi ý AI (suggestions)`, Esc đóng popover), **3 ô ngôn ngữ độc lập**: preset **Người Việt (dễ đọc)** → ghi chú/giải thích tiếng Việt + “Có thể nói” song ngữ; schema chỉ gồm đúng `sayThisVi` (không có `summaryVi`/`titleVi`/`detailVi`), system prompt nêu luật ngôn ngữ cho từng phần, UI hiển thị `sayThis` EN + VI (`[VI] …`) còn ghi chú/gợi ý không có bản VI, kiểm tra kết nối, giữ cấu hình khi đổi provider.
  4. Anthropic-compatible custom gateway: hạ bậc không `output_config`, `x-api-key`, lấy model, kiểm tra kết nối.
  5. **OpenAI-compatible STT + Cloud translator + ModelPicker 144 model**: cấu hình OpenAI STT profile tương thích + Cloud OpenAI (cảnh báo `gpt-4o-transcribe` deprecated), **lấy 144 model → cuộn bằng chuột → End/Enter chọn model cuối → lọc còn 5 → Esc chỉ đóng popover**, lưu khóa mã hóa; **preset Qwen (DashScope quốc tế/Trung Quốc) cho Cloud translator điền đúng endpoint + `qwen-mt-plus`**; phiên live gửi audio đã resample, `session.update` phẳng, không commit tay, translator nhận đúng key/model/không temperature, turn mic/system hiển thị đúng; đổi sang **Cloud Anthropic-compatible** → phiên live gọi `/v1/messages` với `x-api-key`, `max_tokens: 1024`, không thinking/temperature/fallback, STT không đổi cấu hình.
  6. **Local ASR external + local translator** (engine WS mock nhận đúng config custom model `org/my-custom-ct2`, audio, trả partial/final; translator local nhận `temperature: 0`, model tùy chỉnh; nút **Gỡ cài đặt bị khóa khi phiên đang chạy**; **Tạm dừng**: pill `tạm dừng`, thẻ **Đã tạm dừng**, mỗi kênh nhận `finalize`, không gửi audio khi tạm dừng, **Tiếp tục** gửi audio lại; **bật/tắt Mic giữa phiên**: bấm nút Mic → pill `đã tắt`, mic nhận `finalize`, audio mic ngừng trong khi Hệ thống vẫn chạy, bật lại → `đang nghe` và audio mic chạy tiếp; **phân biệt người nói**: engine mock trả `speaker: 1/2/1` → thẻ hiện `Đối tác 1`, `Đối tác 2`, `Đối tác 1` (mic không có speaker vẫn `Bạn`), đổi tên `Đối tác 1` → `Yasin` lan toả cả 2 lượt của người đó, `Đối tác 2` giữ nguyên, lưu vào JSON cuộc họp và Markdown xuất ra); sau khi dừng → **đổi bộ dịch sang Cloud** rồi chạy lại: ASR local giữ nguyên cấu hình, cloud translator được gọi thay cho local; **Cài đặt**: model Qwen tùy chỉnh, ModelPicker preset/empty, **Hướng dẫn cài & kết nối** (lệnh Windows/WSL đúng model, nút Chép, Esc chỉ đóng guide), **dropdown WSL distro** (hoặc hint `wsl --install -d Ubuntu` nếu máy không có distro), engine llama.cpp + GGUF URL + guide, **gỡ cài đặt llama.cpp rồi ASR qua hộp xác nhận** (xóa đúng thư mục VNote quản lý, giữ phần còn lại, cập nhật manifest, nút biến mất), lưu prefs WSL + model tùy chỉnh + GGUF.
  7. **GitHub Copilot (SDK) với fake backend** (`VNOTE_COPILOT_FAKE=1`): Cài đặt → Ghi chú AI → chọn Copilot → trạng thái ban đầu chưa đăng nhập + runtime sẵn sàng; PAT `ghp_` bị từ chối; nhập token `github_pat_…` → **Lấy model** (3 model, chọn `gpt-6`) → trạng thái chuyển sang đã đăng nhập + quota `258/300` → **Kiểm tra kết nối AI** thành công → lưu (token mã hóa DPAPI, không plaintext, prefs `aiProvider: 'copilot'`, `copilotModel: 'gpt-6'`); mở lại giữ nguyên + chip token ••••1234; Demo phân tích qua mock Copilot ra ghi chú thật (không nhãn mô phỏng), đúng model; khởi động lại ở chế độ `quota-error` → lỗi hết quota hiển thị rõ và Demo rơi về ghi chú mô phỏng. Các provider cũ không đổi.
  8. **Họp đa ngôn ngữ Việt ↔ Trung**: Cài đặt → Cuộc họp & âm thanh: đổi Ngôn ngữ đối tác sang Tiếng Trung (ZH) → preview `Mic (VI) → ZH · Hệ thống (ZH) → VI`; hiện gợi ý Qwen3-ASR 1.7B cho `large-v3-turbo`, nút chọn nhanh đổi backend (không cài); chặn lưu khi hai ngôn ngữ trùng nhau; chọn chế độ Khóa/Tự động; lưu/mở lại giữ nguyên. Live với mock engine: kênh mic vi + hệ thống zh → config nhận `language: 'vi'`/`'zh'` + `languageHints: ['vi','zh']`; thẻ hệ thống hiển thị `ZH → VI`, mic `VI → ZH`; request translator có system prompt “from Chinese to Vietnamese” / “from Vietnamese to Chinese” và câu cấm bình luận bản gốc. Chế độ Tự động: config không có `language` khóa nhưng vẫn giữ `languageHints`.
- **GitHub Copilot**: đã kiểm chứng thủ công với tài khoản Copilot thật qua phiên đăng nhập Copilot CLI có sẵn (danh sách 25 model, kiểm tra kết nối trả “OK” + quota, phân tích Demo thật ra ghi chú tiếng Việt); E2E dùng fake backend để không tốn quota. Nhánh fine-grained PAT và bản đóng gói cần kiểm tra thêm khi phát hành.
- **Chưa được kiểm thử với dịch vụ/model thật** trong môi trường phát triển: không có khóa Soniox/OpenAI thật và không tải model nặng/GPU trong E2E. Giao thức Soniox/OpenAI Realtime viết theo tài liệu và được kiểm chứng bằng mock WS; translator & AI notes gọi SDK thật tới HTTP mock đúng chuẩn request/response; sidecar Python test bằng engine giả; script cài/gỡ mới chạy `-DryRun`; luồng gỡ cài đặt Windows được test thật trên manifest/thư mục giả. Khi có GPU/khóa thật, hãy bấm **Kiểm tra kết nối**, cài engine bằng nút trong app rồi chạy thử một cuộc họp ngắn với từng tổ hợp bạn dùng.

---

## 10. Cấu trúc dự án

```
VNote/
├─ src/
│  ├─ main/                    # Electron main process
│  │  ├─ index.ts              # Cửa sổ, IPC (settings/realtime/local/ai/meetings), quyền media
│  │  ├─ soniox.ts             # SonioxSession, TurnBuilder, SonioxManager
│  │  ├─ realtime/             # Lớp phiên dịch realtime đa nhà cung cấp
│  │  │  ├─ facade.ts          # RealtimeFacade, testRealtime, chọn manager theo prefs
│  │  │  ├─ openaiSttManager.ts# OpenAI Realtime / tương thích OpenAI (WS, endpoint detect, resample)
│  │  │  ├─ localAsrManager.ts # Session/Manager WS tới sidecar local
│  │  │  ├─ translationPipeline.ts # partial throttle, hàng đợi final, commit bản gốc khi lỗi
│  │  │  ├─ translatorClient.ts# OpenAI-compatible + Anthropic-compatible translator client/test/list
│  │  │  ├─ translatorPrompt.ts# Template TranslateGemma chính thức + prompt tổng quát
│  │  │  ├─ language.ts · pcm.ts · endpointDetector.ts
│  │  ├─ localEngine/          # Quản lý engine local
│  │  │  ├─ state.ts           # Manifest, đường dẫn VNote quản lý, parse WSL, buildUninstallPlan
│  │  │  ├─ status.ts          # collectLocalEnvironment (GPU, uv, WSL distro, health, Ollama)
│  │  │  ├─ process.ts         # Spawn/stop sidecar & llama-server (Windows/WSL), chờ /health
│  │  │  └─ installer.ts       # LocalTaskManager: cài/gỡ/Ollama pull, validate, log tiến độ
│  │  ├─ ai/                   # Lớp AI notes: anthropic.ts (Claude native/custom), openaiCompatible.ts,
│  │  │                        # copilot.ts (Copilot SDK: auth/status/quota/models/analyze), copilotFake.ts (E2E)
│  │  ├─ settings.ts           # Tùy chọn + mã hóa 5 loại khóa bằng safeStorage
│  │  ├─ meetings.ts           # Lưu/đọc/xóa cuộc họp, xuất Markdown
│  │  └─ __tests__/
│  ├─ preload/index.ts         # contextBridge API (window.vnote): settings, stt, ai, realtime, local, meetings, app
│  ├─ shared/                  # types.ts, languages.ts (catalog ngôn ngữ), aiProvider.ts, realtimeConfig.ts, localModels.ts (catalog + VRAM),
│  │                           # localGuide.ts (sinh lệnh hướng dẫn), labels, markdown, api.ts
│  └─ renderer/src/
│     ├─ App.tsx               # Điều phối cuộc họp, lưu trữ, trạng thái local, toast
│     ├─ components/           # TopBar, TranscriptPanel, CaptionStage, ControlDock, NotesPanel,
│     │  │                     # SuggestionsPanel, HistoryDrawer, ModelPicker, LocalGuidePanel…
│     │  └─ settings/          # SettingsModal (tabs) + RealtimeSettings, AiSettings, draft.ts, engine.ts, parts.tsx
│     ├─ hooks/                # useAudioSession (mic/system/demo), useAnalysis
│     ├─ lib/                  # audio.ts, demo.ts, aiPresets.ts (AI + STT + translator presets), realtimeSummary.ts
│     └─ styles.css
├─ local-engine/               # Python 3.12 sidecar ASR (đóng gói vào resources/local-engine)
│  ├─ pyproject.toml
│  ├─ vnote_local/             # audio, vad, segmenter, models, server, asr/{base,faster_whisper,qwen3}
│  └─ tests/                   # pytest: segmenter + WS protocol
├─ scripts/
│  ├─ e2e.mjs                  # Kiểm thử E2E (8 pha, 51 bước)
│  ├─ mock-servers.mjs         # Mock Soniox / OpenAI Realtime STT / local engine / AI & translator HTTP
│  └─ local-engine/            # install-windows.ps1, install-wsl.sh, uninstall-windows.ps1, uninstall-wsl.sh
├─ resources/icon.png
├─ electron-builder.yml        # Đóng gói kèm local-engine + scripts/local-engine vào resources
├─ electron.vite.config.ts
└─ package.json
```

Biến môi trường: `SONIOX_API_KEY`, `OPENAI_STT_API_KEY`, `TRANSLATOR_CLOUD_API_KEY`, `ANTHROPIC_API_KEY` (và `ANTHROPIC_AUTH_TOKEN` cho Anthropic chính thức), `OPENAI_API_KEY`, `COPILOT_GITHUB_TOKEN` / `GH_TOKEN` / `GITHUB_TOKEN` (Copilot), `COPILOT_CLI_PATH` (dùng CLI Copilot cài sẵn), `COPILOT_HOME`; dành cho kiểm thử/phát triển: `VNOTE_USER_DATA` (đổi thư mục dữ liệu), `VNOTE_DEMO_SPEED` / `VNOTE_DEMO_FAST` (tốc độ Demo), `VNOTE_SONIOX_WS_URL` (ghi đè endpoint WebSocket Soniox), `ANTHROPIC_BASE_URL` (SDK Anthropic tự đọc).

---

## 11. Xử lý sự cố

| Hiện tượng | Cách xử lý |
| --- | --- |
| **Không nhận được âm thanh hệ thống** | Kiểm tra Windows có thiết bị phát đang hoạt động; bật lại kênh **Hệ thống**; nếu vẫn lỗi, tắt kênh Hệ thống và dùng **Mic** với loa ngoài. Trong Windows Settings → Privacy → Microphone, bật quyền cho VNote. |
| **Không thấy tên micro trong danh sách** | Bắt đầu ghi âm một lần để cấp quyền micro, hoặc bấm nút làm mới trong Cài đặt. |
| **“Khóa Soniox không hợp lệ hoặc đã hết hạn”** | Kiểm tra khóa tại console.soniox.com; thử đổi **Khu vực máy chủ Soniox** nếu khóa thuộc khu vực khác; dùng **Kiểm tra kết nối** trong Cài đặt. |
| **“Tài khoản Soniox không đủ số dư…”** | Nạp tiền/kích hoạt thanh toán trong console Soniox. |
| **OpenAI-compatible STT báo 401/403/404** | Kiểm tra API key (bắt buộc với OpenAI chính thức), Base URL (thường kết thúc bằng `/v1`; server Speaches local thường `http://localhost:8000/v1`) và model. Với server local, chọn profile **Tương thích OpenAI** và đảm bảo server đang chạy; bấm **Kiểm tra kết nối** ở tab Phiên dịch realtime. |
| **Mic/Hệ thống thỉnh thoảng chuyển “đang kết nối” rồi mất tiếng, không ra chữ (vLLM WSL)** | Nguyên nhân cũ: state streaming vLLM tăng vô hạn khi hội thoại liên tục (không có khoảng lặng 650 ms) hoặc âm lượng kênh Hệ thống nhỏ (VAD không kích hoạt) → mỗi chunk phải giải mã lại toàn bộ audio, vượt context/VRAM và engine bị kill; app cũ lại lặp “đang kết nối”. Bản mới chỉ gửi vùng có tiếng nói, chốt đoạn tối đa 12 giây, hạ ngưỡng VAD, đưa ngôn ngữ khóa + thuật ngữ vào state, tự khởi động lại engine và nối lại WS nếu engine chết, và hiển thị lỗi thật nếu nạp model thất bại. Cập nhật VNote rồi bấm **Bắt đầu** lại (engine-src trong WSL được tự đồng bộ). |
| **Gợi ý AI lúc tiếng Việt lúc tiếng Anh; `Có thể nói` bị trộn ngôn ngữ** | Mở **Cài đặt → Phân tích**, đặt riêng 3 ô **Ngôn ngữ ghi chú cuộc họp**, **Ngôn ngữ giải thích gợi ý**, **Ngôn ngữ câu “Có thể nói”** (hoặc bấm **Người Việt (dễ đọc)** / **Tất cả English** / **Tất cả song ngữ**) rồi bấm **Gợi ý ngay** để tạo lại. |
| **Bản dịch bị lẫn “The user message is … I need to translate it to Vietnamese, output only the translation.” rồi mới tới bản dịch** | Một số model (vd. Haiku qua gateway) tự nhại lại chỉ dẫn dịch. Bản mới siết prompt dịch (cấm nhắc lại chỉ dẫn, cấm mô tả nhiệm vụ, cấm bọc ngoặc kép) và thêm bộ lọc `sanitizeTranslationOutput` ở client dịch: bóc phần suy luận/chỉ dẫn, lấy đúng bản dịch trong ngoặc kép cuối (hoặc bỏ câu meta), giữ nguyên bản dịch bình thường. Cập nhật VNote rồi chạy lại phiên. |
| **WSL vLLM: “đang nghe” mãi không có chữ / lỗi `nvcc`, `Failed to find C compiler`, `Python.h`, `No available memory for the cache blocks`** | Đã sửa trong bản mới: tắt torch.compile/Inductor (không cần `nvcc`), đặt `max_model_len=4096` + `gpu_memory_utilization=0.55` để đủ KV cache, và chỉ báo “sẵn sàng” sau khi vLLM nạp xong model. WSL cần `gcc` + `python3-dev`: nếu chưa có, chạy trong WSL Ubuntu `sudo apt-get update && sudo apt-get install -y gcc python3-dev` rồi bấm **Bắt đầu** lại. Lần đầu nạp model mất 30–60 giây (trạng thái “đang kết nối…”), sau đó mới “đang nghe” và ra chữ. |
| **“Không kết nối được tới engine local…” sau khi đã cài Windows** | Thường do **cổng 8765 bị ứng dụng khác chiếm** (ứng dụng khác có thể cũng trả HTTP 200 ở `/health` khiến bản cũ tưởng engine đang chạy, rồi WebSocket bị từ chối HTTP 403). Bản mới kiểm tra đúng `/health` của VNote (`service: vnote-local`) và tự chọn cổng trống 8766–8790; cập nhật VNote rồi bấm **Bắt đầu** lại. Nếu đang chọn **Engine có sẵn**, kiểm tra URL WebSocket trỏ đúng engine đang chạy (không trùng ứng dụng khác); nếu vẫn lỗi, xem log panel **Tiến trình cài đặt** hoặc chạy thử lệnh trong **Hướng dẫn cài & kết nối** để xem engine báo gì. |
| **Đang im lặng lại hiện câu vô nghĩa kiểu “Hãy subscribe cho kênh Ghiền Mì Gõ…” / “Thanks for watching”** | Đây là **hallucination của Whisper** khi giải mã khoảng lặng/tiếng ồn (đặc biệt khi khóa ngôn ngữ `vi`). Bản mới bật **Silero VAD** trong faster-whisper (`vad_filter=True` — khoảng lặng/ồn bị loại trước khi giải mã), thêm bộ lọc câu hallucination ở engine + server, và tự đồng bộ `engine-src` khi khởi động phiên nên không cần cài lại model. Cập nhật VNote rồi bấm **Bắt đầu** lại; nếu vẫn gặp với tiếng Trung/Nhật/Hàn, đổi ASR sang **Qwen3-ASR 1.7B**. |
| **Bản gốc tiếng Trung bị gắn nhãn EN/VI hoặc thành tiếng Việt vô nghĩa; dịch sai ngôn ngữ** | VNote bản cũ chỉ hỗ trợ Việt ↔ Anh. Cập nhật bản mới, mở **Cài đặt → Cuộc họp & âm thanh**: đặt `Ngôn ngữ của bạn` = Tiếng Việt, `Ngôn ngữ đối tác` = Tiếng Trung (ZH), chọn **Khóa theo ngôn ngữ đã chọn** → Lưu → Bắt đầu lại. Khi đó ASR kênh Hệ thống nhận tiếng Trung cố định (không tự đoán nhầm), thẻ hiện `ZH → VI`, prompt dịch là Chinese → Vietnamese. Nếu chữ Hán vẫn sai nhiều với `large-v3-turbo`, đổi ASR sang **Qwen3-ASR 1.7B** hoặc faster-whisper **large-v3** (panel Local có gợi ý đổi nhanh). |
| **Bản dịch chèn câu như “the source text is garbled…”** | Prompt dịch tổng quát đã được sửa để cấm bình luận về bản gốc; cập nhật VNote bản mới. Nếu vẫn thấy bản gốc bị “garbled”, nguyên nhân thường là ASR nhận nhầm ngôn ngữ → chọn đúng cặp ngôn ngữ + chế độ Khóa như trên. |
| **“Engine local (ASR) chưa được cài…” / “Không kết nối được tới engine local”** | Chưa bấm cài hoặc đang chọn sai nền tảng/distro. Mở **Cài đặt → Phiên dịch realtime → Local**: chọn đúng Windows / WSL (đúng distro trong dropdown) rồi bấm **Cài trên Windows** / **Cài qua WSL**; hoặc chọn **Engine có sẵn** và kiểm tra URL WebSocket (`ws://127.0.0.1:8765/ws/transcribe`) cùng engine đã chạy chưa. Xem log trong panel **Tiến trình cài đặt**. |
| **Cài ASR Windows báo `'charmap' codec can't encode character 'Đ'`** | Lỗi encoding khi Python in log tiếng Việt ra pipe trên Windows dùng code page cũ (cp1252). Đã sửa bằng cách ép UTF-8 cho stdout/stderr (trong sidecar và script cài). Cập nhật VNote bản mới rồi bấm **Cài trên Windows** lại (script idempotent, venv/deps đã cài sẽ được dùng lại, chỉ tải tiếp model). Nếu tự chạy thủ công, đặt `PYTHONUTF8=1` và `PYTHONIOENCODING=utf-8`. |
| **WSL không có distro / nút “Cài qua WSL” bị khóa** | Cài distro (ví dụ mở PowerShell quản trị viên chạy `wsl --install -d Ubuntu`, khởi động lại nếu cần) rồi bấm **Kiểm tra lại** trong Cài đặt; chọn distro trong dropdown trước khi cài. VNote chỉ liệt kê và cài vào distro có sẵn, không tự tạo distro. |
| **Lỗi hết VRAM / model local chạy rất chậm** | Xem thanh **Ước tính VRAM** và cảnh báo trong tab Phiên dịch realtime; dùng nút gợi ý **Chuyển bộ dịch sang Cloud**, **Dùng TranslateGemma 4B**, **Dùng Qwen3-ASR 0.6B** hoặc **faster-whisper turbo**; với GPU 8GB có thể dùng ASR local + Cloud translator. Không phát hiện GPU NVIDIA → model local sẽ chạy CPU (chậm). |
| **Model tùy chỉnh không nạp được** | faster-whisper chỉ nhận repo/thư mục **CTranslate2** đúng định dạng; llama.cpp chỉ nhận file **.gguf** (và alias của llama-server do VNote chạy là `translategemma`); model quá lớn so với VRAM có thể lỗi OOM. Xem log tiến trình/engine và thử model preset trước để xác nhận engine hoạt động. |
| **Không gỡ được cài đặt / nút Gỡ bị khóa** | Nút **Gỡ cài đặt** bị khóa khi phiên dịch đang chạy — hãy **Dừng** trước. Gỡ chỉ áp dụng cho phần VNote cài (manifest), chọn đúng phía Windows hoặc distro WSL; không đụng Ollama/LM Studio. Nếu manifest hỏng, dùng lệnh gỡ thủ công trong **Hướng dẫn cài & kết nối** (chỉ xóa trong thư mục VNote quản lý). |
| **Qwen (DashScope) báo 401/404 hoặc không thấy model** | Kiểm tra đúng vùng: quốc tế dùng `https://dashscope-intl.aliyuncs.com/compatible-mode/v1`, Trung Quốc dùng `https://dashscope.aliyuncs.com/compatible-mode/v1` — **API key theo vùng, không dùng chéo được**. Chọn preset **Qwen (DashScope quốc tế)** / **Qwen (DashScope Trung Quốc)** rồi bấm **Lấy model** để xem model tài khoản thực có. Với bộ dịch cloud, VNote điền sẵn `qwen-mt-plus` (model dịch chuyên dụng; có thể đổi sang `qwen-mt-turbo`, `qwen-plus`…); với Ghi chú AI, preset điền `qwen-plus`. Nếu endpoint không hỗ trợ JSON Schema, để Định dạng JSON = Tự động (VNote tự hạ bậc). |
| **Bộ dịch local (llama.cpp/Ollama/LM Studio/vLLM) lỗi 404 hoặc không kết nối** | Kiểm tra Base URL đúng cổng: llama.cpp VNote `http://127.0.0.1:8081/v1`, Ollama `http://localhost:11434/v1`, LM Studio `http://localhost:1234/v1`, vLLM `http://localhost:8000/v1`; model phải trùng tên server phục vụ (bấm **Lấy model**); với llama.cpp do VNote quản lý, model phải là `translategemma`. Bấm **Kiểm tra kết nối** để thử dịch một câu ngắn. |
| **Bộ dịch sai chiều / không dịch tiếng Việt tốt** | Chọn đúng kiểu prompt (**Tự động** cho TranslateGemma, **Generic** cho LLM thường); kiểm tra model hỗ trợ tiếng Việt; với TranslateGemma, dùng đúng model `translategemma` (12B/4B/27B) và để **Tự động**. |
| **GitHub Copilot: “Chưa đăng nhập GitHub Copilot…”** | Nhập fine-grained PAT (`github_pat_…`) thuộc tài khoản cá nhân, Account permissions → **Copilot Requests**; hoặc chạy `copilot login` trên máy (VNote tự dùng phiên đăng nhập CLI), hoặc đặt `COPILOT_GITHUB_TOKEN`/`GH_TOKEN`/`GITHUB_TOKEN` rồi bấm **Làm mới** trong tab Ghi chú AI. Classic PAT `ghp_…` không được Copilot hỗ trợ. Kiểm tra tài khoản có gói Copilot đang hoạt động. |
| **GitHub Copilot: “Quota/AI credits” / 429** | Gói Copilot đã hết quota hoặc bị giới hạn tần suất — xem chip quota trong Cài đặt → Ghi chú AI; thử lại sau ngày reset, chọn model rẻ hơn hoặc tăng chu kỳ phân tích. Không dùng Copilot cho bộ dịch realtime. |
| **GitHub Copilot: “Không khởi động được Copilot runtime”** | Bản đóng gói cần `@microsoft/copilot-sdk-win32-x64` trong `resources/app.asar.unpacked`; cài lại VNote, hoặc đặt `COPILOT_CLI_PATH` trỏ tới Copilot CLI đã cài (`copilot --version` để kiểm tra). Có thể thử lại sau khi tắt tiến trình Copilot runtime cũ. |
| **GitHub Copilot: model không khả dụng** | Bấm **Lấy model** để xem model tài khoản/gói hiện có (phụ thuộc gói và chính sách tổ chức) hoặc dùng `auto`; nhập tay tên model chỉ nên dùng khi biết chắc model tồn tại. |
| **AI báo 401/403/429** | Khóa API sai/hết hạn, kiểu xác thực chưa đúng (Anthropic custom: thử `x-api-key` ↔ `Bearer`) hoặc bị giới hạn tần suất; VNote giữ nguyên ghi chú cũ và tự thử lại ở chu kỳ sau (hoặc bấm **Thử lại**). |
| **AI báo 404 (không tìm thấy endpoint/model)** | Kiểm tra Base URL (OpenAI-compatible thường kết thúc bằng `/v1`; Anthropic-compatible **không** gồm `/v1`), tên model (bấm **Lấy model** để xem danh sách) và dịch vụ local đã chạy chưa. |
| **AI báo 400/422 `response_format`/`output_config` không hỗ trợ** | Chọn **Định dạng JSON = Tự động (khuyến nghị)** để VNote tự hạ bậc; với endpoint không hỗ trợ structured output, kiểm tra lại tên model hoặc thử chế độ JSON Object / chỉ nhắc trong prompt. |
| **Ghi chú không tự cập nhật** | Cần bật công tắc **Tự động**, có ít nhất 2 lượt hội thoại mới kể từ lần phân tích trước, và đủ chu kỳ đã đặt. |
| **Mất kết nối Soniox giữa cuộc họp** | VNote tự kết nối lại (tối đa 3 lần); phần câu đang nói dở của kết nối cũ bị bỏ để tránh trùng lặp. Nếu vẫn lỗi, dừng và bắt đầu lại. |
| **Windows SmartScreen cảnh báo khi cài** | Bộ cài chưa được ký số (không có chứng chỉ code signing); chọn *More info → Run anyway* hoặc chạy `release/win-unpacked/VNote.exe`. |
| **Đeo tai nghe** | Khi dùng cả Mic + Hệ thống, tai nghe giúp tránh micro thu lọt tiếng đối tác và tránh nhận nhầm hai lần. |

---

## 12. Giới hạn hiện tại & hướng mở rộng

- **Cặp ngôn ngữ**: mặc định Việt ↔ Anh; đổi được sang các ngôn ngữ trong catalog (`src/shared/languages.ts`: Trung, Nhật, Hàn, Pháp, Đức, Tây Ban Nha, Bồ Đào Nha, Ý, Nga, Thái, Indonesia, Mã Lai, Hindi, Ả Rập, Thổ Nhĩ Kỳ, Hà Lan, Ba Lan, Ukraina, Thụy Điển) cho Local ASR/OpenAI STT + bộ dịch; Soniox `two_way` phụ thuộc danh sách ngôn ngữ Soniox hỗ trợ. Chất lượng nhận dạng ngôn ngữ ngoài Việt/Anh phụ thuộc model ASR (khuyên dùng Qwen3-ASR 1.7B cho tiếng Trung/Nhật/Hàn).
- Ưu tiên **Windows**; bắt âm thanh hệ thống dùng loopback của Electron (Windows). macOS cần cơ chế khác (ScreenCaptureKit / virtual audio device).
- **GitHub Copilot (SDK)** chỉ dùng cho ghi chú/gợi ý AI (không có model STT/ASR để dùng cho phiên dịch realtime); mỗi lần phân tích tốn request/AI credits và có độ trễ cao hơn HTTP chat trực tiếp (qua Copilot runtime/agent), phù hợp với chu kỳ 20–30 giây. Copilot SDK kéo theo runtime ~234 MB nên installer lớn hơn.
- **Local** đã hỗ trợ đầy đủ (faster-whisper / Qwen3-ASR + llama.cpp/Ollama/LM Studio/vLLM hoặc Cloud translator), nhưng chất lượng và độ trễ phụ thuộc GPU/model. Qwen3-ASR trên Windows chạy theo chunk + VAD (không streaming token như vLLM trong WSL); vLLM chỉ hỗ trợ qua WSL/external.
- Ghi chú/gợi ý được cập nhật theo chu kỳ (không streaming từng token) để tiết kiệm chi phí; bản thân phần phiên dịch là streaming theo từng từ.
- Chất lượng ghi chú/gợi ý phụ thuộc model bạn chọn; model nhỏ chạy local có thể trả JSON kém ổn định hoặc bỏ sót ý hơn (chế độ **Tự động** giúp giảm lỗi định dạng nhưng không nâng chất lượng suy luận).
- Cấu hình/model local và các nhà cung cấp cloud mới được kiểm chứng bằng mock trong E2E và dry-run script cài đặt; cần chạy thử thực tế với GPU/khóa của bạn (đặc biệt tải model nặng, llama.cpp CUDA và vLLM trong WSL).
- Chưa có: đăng nhập đồng bộ nhiều máy, xuất DOCX/PDF, đổi tên người nói thủ công, tự động cập nhật (auto-update), ký số bộ cài.
