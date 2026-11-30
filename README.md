# Kelevox

Kelevox is a voice-first Android and browser copilot for delivery riders in India. It builds on [Pillion](https://github.com/jatinvats123/pillion), Jatin Vats’s first-place project at the 2026 Agora Voice AI Hackathon. [Original demo](https://youtu.be/3c9N2AVr5nM).

## Run the web app

Run **docker compose up --build** from this directory with Docker Compose v2.24 or newer. Open **http://localhost:3000**. The main screen, local delivery queue and earnings work without a .env file. **Start ride** connects to the same Agora and Sarvam voice stack as Android when configured. **Browser preview** is a test mode for local speech or typed commands. **Load sample** lets you try the queue. Select English in Settings for English speech recognition.

For local development on Node.js 22 or later, run **npm ci** and **npm run build** in web/, then **npm ci** and **npm start** in backend/. The backend serves the built web UI at the same address.

## Connect live providers

Copy the root .env.example to .env for Docker Compose, or copy backend/.env.example to backend/.env when running Node directly. Leave secrets out of Git.

- Agora live voice needs AGORA_APP_ID and AGORA_APP_CERTIFICATE. Enable Conversational AI, RTC, and Signaling in the Agora project.
- Set SARVAM_API_KEY for the default Sarvam voice stack, and GEOAPIFY_API_KEY for routing, address lookup, and nearby places.
- Set PUBLIC_BASE_URL to the backend’s public HTTPS origin so Agora can call ride tools. Set WEB_LIVE_ENABLED=true to expose the browser voice entry point. Keep the existing ride and minute caps in effect.
- The app defaults to Agora-managed GPT-4o mini with Sarvam speech. To test GPT-6 Luna, set LLM_PROVIDER=openai_byok, OPENAI_MODEL=gpt-6-luna and OPENAI_API_KEY. To test Sarvam v4, set SARVAM_STT_MODEL and SARVAM_TTS_MODEL, and supply a matching TTS voice. Verify these overrides with a live Agora session before using them in the demo.
- Open-Meteo is the default weather source when no OpenWeather key is supplied. Optional intent prefetch and call confirmation via Jev are configured in the environment template.

## Host on Render

Create a Render Blueprint from the repository using `render.yaml`, then enter the Agora App ID and certificate, Sarvam key, and Geoapify key in Render. The service uses its Render HTTPS URL for Agora callbacks automatically. For a custom HTTPS domain, set `PUBLIC_BASE_URL` to that origin. After deployment, `/health` should report `liveVoice: true`, `tools: true`, and `mode: "public"`.

Use the service URL and its generated `APP_KEY` as `KELEVOX_BACKEND_URL` and `KELEVOX_APP_KEY` in the private Android `local.properties`. To override the release URL, set `KELEVOX_RELEASE_BACKEND_URL` to that public HTTPS URL. Render Free can take about a minute to wake after being idle.

## Railway deployment

The hosted prototype is at [kelevox-production.up.railway.app](https://kelevox-production.up.railway.app). Railway builds the shared Dockerfile. Set the live-provider variables on the service and point `PUBLIC_BASE_URL` at its public HTTPS origin.

## Build Android

Open android/ in Android Studio with Android SDK 36 and JDK 17. From android/, run **gradlew.bat :app:assembleDebug** on Windows or **./gradlew :app:assembleDebug** on macOS or Linux.

Debug builds use http://10.0.2.2:3000 by default for an emulator. For a phone, set KELEVOX_BACKEND_URL in android/local.properties to a backend the phone can reach. You can also set KELEVOX_APP_KEY there if the backend uses APP_KEY.

For native navigation, enable Navigation SDK for Android and billing in your Google Cloud project. Set KELEVOX_NAVIGATION_API_KEY in android/local.properties and restrict the key to your Android signing certificate and app ID. Tap **Directions** next to the active drop and accept Google’s navigation terms on first use. The demo order goes to Laxmi Nagar, Delhi.

Android 1.1.5 sends a ride token when stopping voice. Use this version with the updated backend so the app can stop its own live agent immediately.

Both apps can scan and review delivery orders, save a mapped drop, request an ETA, and draft customer messages by voice. When a building cannot be matched, routing may use a verified street, locality, or PIN-code area and mark the point as approximate. Browser OCR uses Tesseract.js and downloads its model files on first use.

ETA needs a recent device location and a configured maps provider, including for sample deliveries. Hinglish mode shows matching Roman-script captions for live voice. English subtitles can be toggled separately.

On the web, **Mark delivered** moves an order from the queue to the browser’s Earnings history. Tap a day to see its deliveries and add or edit a missing payout. The screen labels sample payouts, and live voice reports real payouts only.

The web Safety page previews what an emergency contact sees in Live Guardian. Set `WEB_ANDROID_INSTALL_URL` to your HTTPS APK download URL to show the Android install link.

Android can send an approved SMS over the phone’s SIM, place a call to the saved customer or a number the rider says, accept incoming calls by voice on supported phones, and send SOS to configured emergency contacts. The browser can copy an approved SMS draft.

Say **Open draft** to open an approved WhatsApp message. Say **Send directly** to use the sideloaded debug build’s optional hands-free mode. Enable **Hands-free WhatsApp** in Kelevox Settings and keep the screen unlocked. For ten seconds after approval, Kelevox can tap Send once when WhatsApp displays the verified number and exact message. It then requests a return to the ride. If it cannot verify the chat, it leaves the draft open. Release builds and the browser use WhatsApp drafts.
