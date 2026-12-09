#!/bin/bash
# Resume Tailor one-time setup: Cloudflare Worker + database + GitHub sign-in, then pushes the site config.
# Run from this folder:  bash setup.sh
set -e
cd "$(dirname "$0")"
say() { printf "\n\033[1m%s\033[0m\n" "$1"; }

say "1/6  Installing the Cloudflare tool (wrangler)..."
cd worker
npm install --silent

say "2/6  Logging in to Cloudflare. A browser window will open: click Allow."
npx wrangler login

say "3/6  Creating the database..."
# If your login can see more than one Cloudflare account, pick one so the next commands don't stall.
ACCTS=$(npx wrangler whoami 2>&1 || true)
echo "$ACCTS" | grep -E "│|\|" | grep -Eo "[0-9a-f]{32}" > .acct-ids || true
if [ "$(wc -l < .acct-ids | tr -d ' ')" -gt 1 ]; then
  echo "$ACCTS"
  read -p "You have more than one Cloudflare account. Paste the Account ID to use (from the table above): " CLOUDFLARE_ACCOUNT_ID
  export CLOUDFLARE_ACCOUNT_ID
elif [ -s .acct-ids ]; then
  export CLOUDFLARE_ACCOUNT_ID=$(head -1 .acct-ids)
fi
rm -f .acct-ids
if [ -z "$CLOUDFLARE_ACCOUNT_ID" ]; then
  echo "$ACCTS"
  echo "Cloudflare login didn't work. Run 'npx wrangler login' inside the worker folder, then run 'bash setup.sh' again."
  exit 1
fi
echo "Using Cloudflare account $CLOUDFLARE_ACCOUNT_ID"
# Create it (shows any error), then look up its id. Running this script again is safe.
npx wrangler d1 create resume-tailor > .d1-out.txt 2>&1 || true
cat .d1-out.txt
ID=$(grep -Eo '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' .d1-out.txt | head -1 || true)
rm -f .d1-out.txt
if [ -z "$ID" ]; then
  ID=$(npx wrangler d1 list --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const d=JSON.parse(s).find(x=>x.name==="resume-tailor");process.stdout.write(d?d.uuid:"")}catch{}})')
fi
if [ -z "$ID" ]; then echo "Couldn't create or find the database. Copy everything above and send it to me."; exit 1; fi
perl -pi -e "s/database_id = \".*\"/database_id = \"$ID\"/" wrangler.toml
echo "Database id: $ID"
npx wrangler d1 migrations apply resume-tailor --remote

say "4/6  Deploying the server. If it asks to register a workers.dev subdomain, say yes and pick a name."
npx wrangler deploy
# Deploy once more quietly just to read the address (the first run may have asked questions).
OUT=$(npx wrangler deploy 2>&1)
URL=$(printf "%s" "$OUT" | grep -Eo 'https://resume-tailor\.[a-z0-9-]+\.workers\.dev' | head -1)
if [ -z "$URL" ]; then echo "Couldn't find the server address in the output above. Send it to me."; exit 1; fi
cd ..
perl -pi -e "s#https://resume-tailor\.YOUR-SUBDOMAIN\.workers\.dev#$URL#" docs/config.js
echo "Server is live at $URL"

say "5/6  Make the GitHub sign-in app"
echo "Open https://github.com/settings/applications/new and fill in:"
echo "   Application name:            Resume Tailor"
echo "   Homepage URL:                https://jakebrecknock.com/resume-tailor/"
echo "   Authorization callback URL:  $URL/auth/callback"
echo "Click Register application, then 'Generate a new client secret'."
read -p "Press Enter when you have the Client ID and Client secret on screen... " _
cd worker
echo "Paste the Client ID, then press Enter:"
npx wrangler secret put GITHUB_CLIENT_ID
echo "Paste the Client secret, then press Enter:"
npx wrangler secret put GITHUB_CLIENT_SECRET
cd ..

say "6/6  Publishing the site config to GitHub..."
if [ ! -d .git ]; then git init -b main -q; git remote add origin https://github.com/jakebrecknock/resume-tailor.git; fi
git add -A
git commit -q -m "Connect site to the Resume Tailor server" || true
git push -u --force origin main

say "Done."
echo "In a couple of minutes, open https://jakebrecknock.com/resume-tailor/ and Sign in with GitHub."
echo "Admin page: https://jakebrecknock.com/resume-tailor/admin.html"
echo "(Admin works when your GitHub account's primary email is jakebrecknock@icloud.com: github.com/settings/emails)"
echo "Server check: $URL/api/health"
