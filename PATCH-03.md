# Patch 03 — Tab 1: drop the verified and follower filters

## Change

Remove `author.isBlueVerified === true` and `author.followers > 50` as hard filters.

Do **not** delete the code. Move both into settings as toggles, stored in `rg:settings`:

```ts
{
  requireBlueCheck: false,   // was: always true
  minFollowers: 0,           // was: 50
}
```

Render them in the Settings panel as a checkbox and a number input, both defaulting to the values above. If a search dries up later you can put them back without another rebuild.

Also strip `filter:blue_verified` from the query suffix in `lib/queries.ts` if it's present there — it's redundant now and it silently filters server-side.

## Keep the signals visible

The filters go, the information stays. Every card must show, at a glance:

- blue check badge, or a grey dot if the author has none
- follower count, formatted (`847`, `12.4K`)
- account age or join date if the API returns it
- a **"low signal"** amber tag when the author has under 50 followers **and** no blue check

Sort stays newest-first. Don't sort by follower count — being early is worth more than the author being big.

## Feed cap

Raise the Tab 1 cap from 25 to **40** posts per refresh, since a lot more will now qualify. The daily copy counter stays as-is.

## Everything else unchanged

The already-follows-me check, the 24h window, the niche gate, the one-post-per-author rule and the dedupe engine all stay exactly as they are.
