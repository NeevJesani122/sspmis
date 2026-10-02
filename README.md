# MIS — Vite + Node + Firebase migration

This is the first migration stage from the Google Apps Script MIS.

## Architecture

- `frontend/` — Vite frontend. The existing Apps Script UI is preserved initially.
- `backend/` — Node.js + Express API.
- `firebase/` — Firestore and Storage security rules.
- `scripts/` — data migration scripts will go here.

## Important

The existing UI still contains legacy `google.script.run` calls. They are intercepted by
`frontend/src/api-compat.js` and sent to the Node API.

This is intentional: it lets the application migrate function-by-function without
rewriting the entire 6,000+ line UI at once.

The next migration stages are:

1. Configure Firebase.
2. Migrate users to Firebase Authentication.
3. Import Google Sheet data into Firestore.
4. Implement every remaining Apps Script function in the Node backend.
5. Replace the compatibility layer with normal `fetch`/service calls.
6. Add Firebase Storage uploads.
7. Test each role and permission.
8. Deploy frontend/backend.

## Local development

### Frontend

```bash
cd frontend
npm install
npm run dev
```

### Backend

```bash
cd backend
npm install
npm run dev
```

The Vite development server proxies `/api` to `http://localhost:3000`.

## Security

Do not put Firebase Admin credentials in the frontend or commit `.env`.
Passwords from the old spreadsheet must not be copied into Firestore.
Use Firebase Authentication for passwords.
