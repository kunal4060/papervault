# Cloudinary Setup — PaperVault (FREE, no card)

Firebase Storage ko Blaze (paid) plan chahiye, isliye PaperVault ab **Cloudinary free tier** use karta hai PDF uploads ke liye. Firestore (database + auth) waise hi Firebase pe rahega — sirf **file storage** Cloudinary pe gaya hai.

## Ek baar ka setup (5 min)

1. **Free account banao:** https://cloudinary.com/users/register_free — card nahi mangta.
2. **Cloud name copy karo:** Dashboard ke top pe dikhega (e.g. `dxyabc123`).
3. **Unsigned upload preset banao — LOCKED DOWN (yehi asli security hai):**
   - Dashboard → Settings (gear icon) → **Upload** tab → **Upload presets** → **Add upload preset**
   - **Signing Mode:** `Unsigned` (static site hai, backend nahi — preset naam public hoga)
   - **Asset folder:** `papervault/uploads`
   - **Disallow public ID:** ON · **Use filename as public ID:** OFF · **Append unique suffix / Unique filename:** ON · **Overwrite:** OFF
   - **Allowed formats:** `pdf` ONLY (blank = sab formats allowed — kabhi blank mat chhodo)
   - **Format (conversion):** blank · **Access mode / delivery type:** Public / Upload
   - **Tags:** `papervault-ugc` · **Moderation:** OFF (Firestore moderation hi gate hai)
   - **Max file size:** `25 MB` agar field dikhe toh
   - **Save**. Preset ka naam copy karo.
4. **`.env` me daalo** (project root me `.env` file banao agar nahi hai):
   ```
   VITE_CLOUDINARY_CLOUD_NAME=tumhara_cloud_name
   VITE_CLOUDINARY_UPLOAD_PRESET=tumhara_preset_naam
   ```
5. **Rebuild + redeploy:** `npm run build` → `dist/` ko gh-pages pe push karo.

## Kaise kaam karta hai

- `src/lib/cloudinary.js` — upload logic (same function names as old `src/firebase/storage.js`).
- PDFs `raw` type se upload hote hain → `https://res.cloudinary.com/...` wala permanent URL Firestore ke `uploads` record me save hota hai.
- Free tier: ~25 GB storage/bandwidth per month — PaperVault ke ~200 MB ke liye bahut hai.

## Note

- Cloud name + preset naam **public** hain (frontend bundle me hain) — ye secret nahi hain, lekin iska matlab hai **koi bhi seedha Cloudinary API ko PDF bhej sakta hai**, site/login bypass karke. LoginGate sirf app + Firestore record ko bachata hai, Cloudinary account ko nahi.
- Isliye preset restrictions (pdf-only, disallow public ID, fixed folder, size cap) hi asli enforcement hain — inhe kabhi relax mat karo. Unsigned upload existing asset ko overwrite nahi kar sakta (Cloudinary overwrite hamesha false rakhta hai), aur code random public_id use karta hai taaki koi official paper ka id pehle se claim na kar sake.
- Cloudinary **API secret kabhi** frontend / `VITE_` var / repo me mat daalo. Signed uploads chahiye toh pehle ek chhota backend (e.g. Cloudflare Worker) lagega jo Firebase login verify karke signature de.
