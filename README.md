# MyShift_GHS — GHS Healthcare Support Services Office Portal

Real-time employee time in/out portal synced to PC system time, GPS location capture, payslip management, non-Gmail staff accounts, and an administrative attendance console backed by Firebase.

## Local Development

```bash
npm install
npm run dev
```

The app runs on `http://localhost:3000`.

## Push to GitHub (`ghs-office-portal`)

1. Create an empty repository named **`ghs-office-portal`** on GitHub (do not initialize with a README or `.gitignore`).
2. Push this codebase from your terminal:

```bash
git branch -M main
git remote add origin https://github.com/<YOUR_GITHUB_USERNAME>/ghs-office-portal.git
git push -u origin main
```

## Deploy on Vercel

1. Go to [Vercel](https://vercel.com/new) and import the **`ghs-office-portal`** GitHub repository.
2. Vercel auto-detects **Vite** from `vercel.json`:
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
3. *(Optional)* Under **Environment Variables**, add `VITE_GOOGLE_MAPS_API_KEY` if you want embedded Google Maps pins and street-address lookup on the Live Attendance map.
4. Click **Deploy**.

## Required Firebase Console Setup for Vercel

Your Firebase web config is already included in `firebase-applet-config.json` (project `marklar-bond-qg33w`). After your Vercel URL is created (for example `https://ghs-office-portal.vercel.app`), complete these checks in the [Firebase Console](https://console.firebase.google.com/):

1. **Authorize Your Vercel Domain (Required for Google Sign-In)**
   - Go to **Authentication** → **Settings** → **Authorized domains** → **Add domain**.
   - Add your Vercel domain (`ghs-office-portal.vercel.app` and any custom domain).
2. **Enable Email/Password Provider (Required for Non-Gmail Staff Login)**
   - Go to **Authentication** → **Sign-in method**.
   - Ensure **Google** and **Email/Password** are both **Enabled**.
3. **Firestore Security Rules**
   - Security rules live in `firestore.rules` and schema definitions in `firebase-blueprint.json`.
   - Review and update rules before broad rollout if your organization adds new roles or policies.
