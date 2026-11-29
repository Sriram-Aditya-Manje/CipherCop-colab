# Run SurgeForce (fire) locally

Live site: https://ciphercopfire.vercel.app

## 1. Just the page (no alerts)

The page is plain HTML and JavaScript, with no build step. Any static server works:

```bash
git clone https://github.com/Sriram-Aditya-Manje/CipherCop-colab
cd CipherCop-colab
python -m http.server 8000        # or: npx serve .
```

Open http://localhost:8000. Alerts are logged as simulated, because `api/notify` only runs on Vercel.

## 2. With the alert service

```bash
npm i -g vercel
vercel dev                        # http://localhost:3000, runs api/notify.js too
```

Put the keys in a `.env.local` file next to `index.html`. Never commit it:

```
TWILIO_ACCOUNT_SID=...
TWILIO_AUTH_TOKEN=...
TWILIO_FROM_NUMBER=+1...
TWILIO_WHATSAPP_FROM=+14155238886
ROLE_FIRE=wa:+91XXXXXXXXXX,sms:+91XXXXXXXXXX
ROLE_POLICE=...   ROLE_HOSPITAL=...   ROLE_TRAFFIC=...   ROLE_PUBLIC=...   ROLE_POWER=...
DEMO_KEY=optional-shared-word
```

Targets are `sms:`, `call:`, `wa:` (WhatsApp through the Twilio sandbox; each phone joins it once) or `tg:<chat id>`.

## 3. Try it

1. **Prevent:** click a ward to see its riskiest places. Change the colouring with Expected fires, Tender reach or Places only.
2. **Simulate a fire:** click the map or use "Use my current location", then add photos (camera, upload or demo CCTV frames).
3. A photo with no fire is refused. Stock or web photos get a low trust score.
4. Raise the incident. Actions follow the level, the time and the date.
5. **Gear icon:** set the street map and key, the alert service, the detector confidence, the level thresholds and the data files.

Location needs `localhost` or `https`.

## 4. Data and model

- `data/*.json` is built by `python scripts/build-firesight-data.py <ciphercop-news folder> data`.
- `models/best.onnx` is the fire detector, and `models/metrics.json` holds its test scores. Replace both to update it.
