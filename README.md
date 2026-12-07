# Brief: breaking news alerts + automatic Instagram posts

## What it does

1. Every 5 minutes, GitHub checks about 16 news outlets (`breaking-alerts.js`). Big stories still get a Discord alert, same as before.
2. The bot also makes Instagram posts, but only about stories that are **trending or likely to go viral**:
   - breaking alerts the AI rates 7/10 or higher for viral potential, or that match what people are searching on Google right now (Google Trends) or reading on Wikipedia
   - every 2 hours it also checks Google Trends for a trending story that fits Brief (no game scores, gossip or rumors)

   For the story it picks:
   - it reads the actual news articles
   - the AI writes the slides and the caption using only facts from those articles, with hook phrases ("JUST IN", "This is huge", "Here's what you need to know") and the exact words people are searching for on the slides, in the caption and in the hashtags (5, Instagram's limit). Captions never have emojis: the bot takes out any that slip in, even from a caption someone writes by hand
   - a second AI pass checks it against the articles, and every number is checked automatically (numbers that aren't in the articles get taken out)
   - it picks the template that fits the kind of story, and writes in that template's voice:
     - **A** (swap style) or **B** (newspaper style), taking turns: longer stories with at least 4 real numbers (they have the stats slide)
     - **C** (D.C. style): longer, complicated stories with two sides and open questions
     - **D** (serious headline): one photo with a calm newspaper headline, for serious news
     - **E** (shocker): one photo with a NEWS-style tag and a huge all-caps headline, for jaw-dropping news
     - **F** (twist): a big photo, a circle photo and an all-caps curiosity headline with a gray twist line, for ironic or surprising stories
     - **G** (what just happened): a cover plus one photo slide per moment, for stories that unfold step by step
     - **H** (meme): two photos per slide with subtitle-style text: a setup and a punchline in the people's exact words, for funny or blunt exchanges (only when the articles have the quotes, never for tragedies)
     - the Discord preview says which template it picked and why. D, E and F are single photos (the caption tells the details); the rest are carousels
     - so the posts don't all look the same, the bot never uses the same template twice in a row and never makes a third single-photo post in a row: it takes the AI's next-best pick instead. A link you send with the url box always gets the best fit
3. A preview shows up in your Discord channel with ✅ and ❌ under it. Tap ✅ and it posts to Instagram within about 5–15 minutes. Tap ❌ to skip it.
4. **Something to fix first?** Anyone in the channel can reply to the preview:
   - say what to change in plain words ("take out the Moon part", "make the title shorter") and the AI redoes the post, still using only facts from the articles
   - or make the change yourself: `"old words" -> "new words"` (one per line) swaps words on the slides and in the caption, and `caption: your caption` replaces the whole caption
   - pictures: "find pics" makes the bot search online for free photos that fit the story, or pick the words yourself: "find pics of Kalahari elephants". "different photo" swaps in other photos it already found, or attach your own picture to the reply. Add "slide 2" or "page 2" (or "the page that says ...") to change just that slide. "that photo doesn't fit" replaces the photo the last change put in, and "same photo twice" takes out the repeat.

   The updated version shows up as a new preview within about 5 minutes. Tap ✅ on the new version to post it. Reply `help` to a preview to see these options in Discord. If `DISCORD_APPROVER_IDS` is set, only those people can approve or change posts.
5. **Need a post taken down?** Reply `delete` to the bot's "Posted on Instagram" message, or send `delete` with the post's Instagram link (works for any post on the account). The bot asks you to confirm: tap 🗑️ on its message, and the post is deleted within about 5 minutes. If nobody taps 🗑️ within 2 hours, nothing happens. Replying `delete` to a draft that isn't posted yet just skips it. Deleting needs a token with the `instagram_manage_contents` permission (step 3).

Limits: 2 posts a day max, at least 3 hours apart, only between 7 AM and 11 PM Eastern. Deleted posts don't count. Previews you don't answer expire after 12 hours.

The slides use real photos with a "Photo via ..." credit on each: first the articles' own photos (for example "Photo via NPR"), then free photos of the places, people and buildings in the story from Wikimedia Commons and, when that's not enough, from Openverse (Flickr and other open photo collections). Free photos are credited in the caption, as their licenses ask. Templates A, B, D and E have one photo; F has two; C has five (the cover, slide 2, both boxes on the "two sides" slide and the circle on the last slide); G has one for the cover and one per step (each step's photo is searched for that step); H has two per quote slide (photos of the people speaking). Every spot gets its own photo: when the articles and the first searches don't have enough, the bot keeps searching with other words (new ones from the AI, then the names in the headline, then the hashtags) until each spot has one. The same photo is never used twice, not in one post (the bot compares the pictures themselves, so a copy under another link counts too) and not in a later post (it remembers the photos it has posted). If a spot still has no photo after all that, it shows the built-in yellow art, and the next change you ask for tries again. To change pictures, reply to the draft: "find pics" (or "find pics of ..." with your own search words), "different photo", or attach your own picture (add "slide 2" to put it on slide 2).

---

## Setup (about 20 minutes)

### Step 1: Put the files in your GitHub repo
Upload everything in this folder to the repo that runs your alerts, keeping the folders as they are (`insta/`, `tools/`, `.github/workflows/`). It replaces the old `breaking-alerts.js` and workflow file.

The repo has to stay **public**. Instagram downloads the slides from it, and public repos get free Actions minutes. No keys are in the code. They all go in secrets (step 4).

### Step 2: Make the Discord bot
1. Go to discord.com/developers/applications → **New Application** → name it something like "Brief Bot".
2. Click **Bot** on the left → **Reset Token** → copy it. This is your `DISCORD_BOT_TOKEN`. Don't share it.
3. Click **OAuth2** → **URL Generator** → check **bot**. Under bot permissions check: View Channels, Send Messages, Attach Files, Embed Links, Add Reactions, Read Message History. Open the link at the bottom and add the bot to your server.
4. In Discord: User Settings → Advanced → turn on **Developer Mode**. Right-click the channel where you want the previews → **Copy Channel ID**. This is your `DISCORD_CHANNEL_ID`.
5. Optional: on the **Bot** page, turn on **Message Content Intent**. The bot can read replies to its previews without it as long as the reply keeps the @ mention on (Discord's default). With it on, replies always work.

### Step 3: Get the Instagram token
1. Go to developers.facebook.com → **My Apps** → **Create App**. Pick the use case for managing messaging and content on Instagram.
2. In the app, open **Instagram** → **API setup with Instagram business login**.
3. Click **Add account** / **Generate token** next to @brief_world_news and log in to Instagram. Copy the token. This is your `IG_ACCESS_TOKEN`. It lasts 60 days, and step 5 renews it for you.
   - If it asks you to accept a tester invite first: on instagram.com go to Settings → Apps and websites → Tester invites → Accept, then try again.
   - The account has to be public and professional (you already switched it to Creator).
4. The app can stay in development mode. You're only posting to your own account.
5. For deleting posts from Discord, the token also needs the `instagram_manage_contents` permission, and it has to be a Facebook-login token (starts with EAA). Run **mode = check** (step 6) to see if yours can delete.

### Step 4: Add the secrets
On GitHub: your repo → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**. Add:

| Secret | What it is |
|---|---|
| `DISCORD_BOT_TOKEN` | from step 2 |
| `DISCORD_CHANNEL_ID` | from step 2 |
| `IG_ACCESS_TOKEN` | from step 3 |

Keep the ones you already have (`GROQ_API_KEY`, `DISCORD_WEBHOOK_URL`, `NTFY_TOPIC`).

### Step 5: Let the Instagram token renew itself
1. Go to github.com/settings/personal-access-tokens → **Generate new token** (fine-grained).
2. Repository access: only this repo. Permissions: **Secrets → Read and write**. Pick the longest expiration.
3. Add it as a repo secret named `GH_PAT`.

The "Refresh Instagram token" workflow then renews the token on the 1st and 15th of every month. You can also run it by hand from the Actions tab.

### Step 6: Test it
Go to the **Actions** tab → **Breaking news alerts + Instagram posts** → **Run workflow**:
- **mode = check**: posts a checklist in your Discord channel showing which keys work, and whether the bot can delete posts.
- **mode = sample**: sends a sample post (the Ghana malaria story) to Discord. Tap ✅ to test approvals. A sample never gets posted.
- **mode = now**: posts the drafts you already approved right away, all of them, without waiting between posts and at any hour. The daily limit still counts.
- **mode = latest**: like now, but only posts the draft you approved most recently. The other approved drafts keep their normal times.
- **mode = trend**: the bot looks for a trending story right now (instead of waiting for its 2-hour check) and sends you a draft if one fits. This is the real thing: the bot picks the story and writes it.
- **url = any article link**: makes a real draft from that article right away. Good for posting a story the bot didn't pick. Put a letter from A to H in the **template** box to choose the template (leave it blank and the bot picks the one that fits the story). Put a number in the **slides** box to cap how many slides it gets, and use the **note** box to tell it what to focus on (like which quote to use). To write a post yourself, put its text as JSON in the **copy** box (the template's fields, plus "photos": Wikimedia Commons file names in order); the AI won't change it.

---

## Settings you can change
Repo → Settings → Secrets and variables → Actions → **Variables** tab → New repository variable.

| Variable | Default | What it does |
|---|---|---|
| `POST_MIN_SCORE` | 7 | how big a breaking story has to be (1–10) to be considered for Instagram |
| `VIRAL_MIN_SCORE` | 7 | how likely to go viral (1–10) a story has to be, unless it's trending on Google or huge news (9+) |
| `TREND_MIN_TRAFFIC` | 200 | how many Google searches a trend needs before the bot considers it (Google's feed shows early counts like 200+, 500+, 1000+) |
| `TREND_CHECK_HOURS` | 2 | how often it checks Google Trends for a new story |
| `USE_TRENDS` | true | false = only use breaking alerts, no Google Trends |
| `MAX_POSTS_PER_DAY` | 10 | most posts in one day |
| `MIN_HOURS_BETWEEN_POSTS` | 1 | hours between posts |
| `POST_HOURS` | 7-22 | hours (Eastern) when posting is allowed |
| `MAX_DRAFTS_PER_DAY` | 15 | most previews it sends you in a day |
| `DRAFT_EXPIRE_HOURS` | 3 | how long a preview waits for your ✅ or ❌ before the bot deletes it |
| `DISCORD_APPROVER_IDS` | anyone | your Discord user ID (comma list for more people) so only you can approve |
| `USE_ARTICLE_PHOTOS` | true | false = don't use the news articles' photos |
| `USE_FREE_PHOTOS` | true | false = don't add free photos (Wikimedia Commons, Openverse) of the places and people in the story when a draft is made. "find pics" still works |
| `AUTO_POST` | false | true = post without waiting for ✅ (you can still ❌ within 5 minutes) |
| `AI_LABEL` | false | true = adds Instagram's "AI info" label to posts |

Any of these can be temporary: add `until` and a date, like `0 until 2026-12-03`. Starting that day (Eastern time) the bot ignores it and uses the normal value again.

## Good to know
- **Music and Stories can't be done by the API.** Instagram doesn't let apps add songs or post Stories, so posts go up without music.
- **Photos:** news photos belong to the outlet or photographer. A credit line isn't permission, so an outlet can ask Instagram to take a post down. If that becomes a problem, set `USE_ARTICLE_PHOTOS` to false and the bot will only use free photos from Wikimedia Commons and Openverse (those are fine to use with the credit line the bot adds).
- **Still read the preview before you tap ✅**, especially for crime stories. The fact check catches a lot, but not everything.
- The slide backgrounds for A, B and C are in `insta/templates/` (D-H are drawn in code, in `insta/render.js`). The Python code that drew them is in `tools/`, in case you want to change the art later.
- See what a template looks like on your own computer: `npm install`, then `node insta/render.js insta/fixtures/sample-copy.json B out/` (needs Google Chrome installed).
- GitHub pauses scheduled workflows in public repos after 60 days with no new commits. Posting pushes the slide pictures, which counts, but if alerts ever stop, check the Actions tab and turn the workflow back on.
- Keys that were pasted into code or chats before (the Groq, Pexels and JSONBin keys in the old index.html, and the old Discord webhook URL) should be replaced with new ones.
