# Optional Holm deployment

Prototype for [SVG-Edit #1118](https://github.com/SVG-Edit/svgedit/issues/1118). This folder packages the existing SVG-Edit build with an opt-in, same-origin library of private SVG drawings. The stock SVG-Edit entry point, Vite build and Netlify setup are unchanged. The Holm page uses the stock editor and file menu, and adds a top-right avatar with an account and private drawing library popover. It retains the stock tab title and favicon, and stabilizes the order of toolbar buttons that upstream extensions insert asynchronously.

## Build and validate

From the repository root, with the project’s Node.js version and the Holm CLI:

```sh
npm ci
node holm/build.mjs
holm app identity generate ./holm
holm app validate ./holm --spec-v1
```

If the upstream build is already current, use `node holm/build.mjs --reuse-build` to copy it without rebuilding. The build replaces `holm/web/`; run identity generation after it. Both build and identity output are ignored during source development. The build puts editor scripts, styles, icons and extensions under a content-versioned `/assets/` URL so browsers can reuse them across refreshes. The entry page and authenticated drawing responses are not made immutable. Holm does not install dependencies or run the build on the node. Before tagging a distributable `holm/vX.Y.Z` release, review the actual bundle’s redistribution notices and include the prebuilt folder and identity output in that tag.

To deploy, use a Holm peer and app hostname you are authorized to use, with a sign-in provider enabled on the node:

```sh
holm @<peer> app deploy ./holm --spec-v1 --host <allowed-host>
```

## Behavior

- Signed-out users can use the stock editor and local file actions. Open the top-right avatar to sign in. Once signed in, the avatar shows your Holm profile and gives you access to Account, Sign out, and your private drawings.
- **Save** in the avatar menu creates a document on a new or local canvas. It updates the open Holm drawing only when the revision matches. Use **Save a copy** to keep edits after a conflict.
- Each saved drawing is an opaque SVG string in a member-scoped document store record. The app serves it only in authenticated, non-cacheable JSON; it does not publish SVG files as top-level pages. The editor loads them using its existing sanitizer.
- The Holm library limits SVG content to **256 KiB** per drawing. Larger drawings can still use local Save or Export. Linked images may need to be embedded for a drawing to look the same on another device.
- The Holm page does not restore or persist drawings through the stock browser-recovery extension, to avoid leaving an account drawing in browser storage. This does not change the standard non-Holm deployment. No autosave, sharing, sync between nodes, or collaboration is included.

## Tests

```sh
npm run lint
node --test holm/test/api.test.mjs
npx playwright install chromium
node --test holm/test/browser.test.mjs
```

The browser test serves the built editor on loopback and uses the real adapter handler with an in-memory Holm API fixture. It does not verify the deployed Holm runtime. On a test node, use two sessions for the same member to save, reopen, and update a drawing, then sign in as another member and confirm their list is empty and that a known document ID is not accessible.
