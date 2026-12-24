# Market Intelligence (MI-1 and MI-2)

Shows retailers the businesses around them, from free public data (Overture Maps Places).
This folder is the foundation (MI-1). The first screen, Potential Competitors (MI-2), is `src/pages/CompetitorsPage.tsx`
with its parts in `src/components/market`. **No host is connected**, so a built app says the data is not available yet.

| File | Does |
|---|---|
| `types.ts` | Records, queries, results and the `MarketDataProvider` interface |
| `categories.ts`, `labels.ts` | Classification: 11 categories, match labels, possible duplicates |
| `geo.ts`, `filtering.ts` | Distance, and what belongs in a search |
| `datasetFormat.ts`, `provider.ts` | Reading and checking files, and the provider |
| `httpSource.ts` | Reads the files over HTTP, with a time limit and retries |
| `privacy.ts` | The check every record must pass |
| `coverage.ts`, `messages.ts` | Limited data, and the wording for every result |

## Rules to keep

- **Free only.** No paid or AI service, and no fallback to one. Without data, `unconnectedProvider` says so.
- **Incomplete is never shown as complete.** Any missing, damaged or unreadable file, unknown category or
  withheld record makes the result `incomplete`.
- **Uncertain records stay visible**, with their label.
- **The dataset never goes into Git or the app bundle.** Test data is in `tests/fixtures`.
- **Nothing about the shop leaves the browser.** A file source is given a file path only.
- **Screens belong behind the retailer checks** in `src/App.tsx` (`ProtectedRoute`, `RequireBusinessSetup`).

## Privacy

The app refuses a file with any column that is not in `PUBLISHED_COLUMNS`, and leaves out a record with a phone
number, email or social link. **It can't tell whether a business name is a person's name.** So:

1. A release is served only if it is in the provider's `approvals`, after someone has reviewed it by hand.
2. The provider needs a list of removed listings. If the list can't be loaded, nothing is shown.
   Listings are named by `key`. A key may change when the source changes its own identifier, so check
   removals again for every new release.

Still to decide: who reviews a release, how people ask for removal, and where that list is kept.

## Coverage threshold

`PROVISIONAL_COVERAGE_RULE` (fewer than 500 "Good match" or "Likely" shops within 5 km) comes from a few places
tested in Phase A4. **It is not proven for the whole country.** Test it in more places before a screen relies on it.

## Connecting a host later

In `src/lib/marketProvider.ts`, replace `unconnectedProvider` with `createPartitionedProvider`, given a
`createHttpSource` for the host's address and real `approvals` and `removals`.
The file check needs a secure address (https or localhost).
A host would see which area files are asked for, so it could tell the rough area of a search, never the exact shop.

## Potential Competitors (MI-2)

- The shop's location is typed in by the retailer. It is never guessed from the city.
- The location, tracking, "Not a competitor" and notes stay in the open page. **Nothing is saved**, and the page says so.
  Saving them needs a database table with access rules, which needs separate approval.
- The distance map is drawn in the browser. It shows direction and distance, not streets, and uses no map service.
