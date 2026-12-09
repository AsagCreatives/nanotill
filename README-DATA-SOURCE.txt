NANO TECH: DEVICE DATA FROM THE DEVICE SPECS API
================================================

1. COPY THESE FILES into your Netlify project (keep the folders), then redeploy
     public/index.html                    the one page (valuer, repair booking, staff area)
     netlify/functions/submit.mjs         (replaces your current one)
     netlify/functions/catalog.mjs        NEW
     lib/devicespecs.mjs                  NEW
   Your other files (auth.mjs, inbox.mjs, prices.mjs, netlify.toml, package.json) stay as they are.

2. GET AN API KEY
   Open https://ds.gtgroup.dev/specs and use "Get Free API Key" (it goes through RapidAPI).
   In Netlify > Site configuration > Environment variables, add:
        RAPIDAPI_KEY   =  your key
   Then redeploy. If your plan gives you a direct address instead of RapidAPI, also set
        DEVICESPECS_BASE_URL  =  that address      (and DEVICESPECS_API_KEY instead of RAPIDAPI_KEY)
        DEVICESPECS_KEY_HEADER = the header name it expects (default: x-api-key)

3. CHECK IT WORKED
   Open  your-site/#staff , sign in, tap the "Data" tab.
   - "Connected ... 7 brands with model counts" means it is working.
   - "Check one model" (e.g. Google, Pixel 9 Pro) shows the fields the API sent and what the page reads from them.
     If a colour or storage size looks wrong, the field list shown there tells us what to adjust.

OPTIONAL SETTINGS (Netlify environment variables)
   DEVICESPECS_MIN_YEAR        oldest release year to list         (default: 6 years ago)
   DEVICESPECS_MAX_PER_BRAND   most models listed per brand         (default: 70)
   DEVICESPECS_DAILY_LOOKUPS   most new model look-ups per day      (default: 400)

HOW IT USES YOUR API ALLOWANCE
   The model lists are fetched once a week (7 calls). Colours and specs for a single model are fetched only when
   someone first picks that model, then kept for 30 days. Made-up model names never reach the API.

WITHOUT A KEY, OR IF THE API IS DOWN
   Nothing breaks: every page keeps using its built-in device lists.
