# E.D.I.T.H. OS — Smart-Glasses Live AR OSINT & Voice Personal Assistant

Live optical target-lock HUD and conversational AI personal digital assistant built for the **You.com Special Track**, powered by **5 You.com APIs** (`Web Search + Knowledge Core`, `Contents`, `Research JSON`, `Finance Research`, `Answer`, plus `Free MCP` fallback), optional **SerpAPI Google Lens** reverse-face search, and **Neural Voice TTS (`edge-tts`) + Live Speech-to-Text**.

## Key Capabilities

- **Optical Target Lock + Reverse Face Search**: Browser-local biometric matching via `@vladmandic/face-api`, badge/text OCR via `tesseract.js`, and optional Google Lens reverse-face identification (`POST /api/visual-lookup`).
- **5-API Streaming OSINT Dossier (`/api/scan/stream`)**: Parallel Web Search, Contents Markdown extraction, schema-enforced Research JSON briefs, and Finance Research market context with namesakes disambiguation and clickable citations.
- **Personal Digital Assistant Mode (`/api/assistant`)**: Intelligent query router combining `Contents + Answer` (for pasted URLs), `Search Knowledge Core + Finance Research` (for markets/tickers/crypto), `Research` (for deep comparisons), `Answer` (for fast Q&A), and automatic optical-lock awareness when asking about the currently locked person.
- **Two-Way Voice Conversation (`LIVE CONVO`)**: Real-time Web Speech API live captions (`SpeechRecognition`) paired with neural `audio/mpeg` speech synthesis (`POST /api/tts` via `edge-tts`, with automatic browser `speechSynthesis` fallback), barge-in interruption, and automatic mic re-arming.

## Setup Instructions

### 1. API Keys (`backend/.env`)
Copy `backend/.env.example` to `backend/.env`:
- **Required for 5-API Live Mode (`YDC_API_KEY`):** Get starter credits at https://you.com/platform
- **Optional for Stranger Face Lookup (`SERPAPI_KEY`):** Get free searches at https://serpapi.com/manage-api-key

### 2. Backend (`Python 3.10+`, port `8000`)
```bash
cd backend
python -m venv .venv
# Linux/macOS: source .venv/bin/activate
# Windows PowerShell: .venv\Scripts\Activate.ps1
pip install -r requirements.txt
cd ..
uvicorn backend.main:app --host 0.0.0.0 --port 8000
```

### 3. Frontend (`Node.js 18+`, port `3000`)
```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:3000** in Chrome or Edge, allow camera + microphone access, and either lock onto a target or toggle **LIVE CONVO** to speak directly with E.D.I.T.H.

## Tests
```bash
pytest backend/tests/test_api.py -v
```
