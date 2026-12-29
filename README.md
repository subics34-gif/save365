# SAVE 365

Offline 365-day savings challenge (installable web app). No build step, no dependencies.

## Publish on GitHub Pages
1. Create a repository and upload all these files to its root.
2. Settings → Pages → Deploy from a branch → `main`, `/ (root)`.
3. Open the Pages link on your phone.
   - iPhone: Safari → Share → Add to Home Screen.
   - Android: Chrome menu → Install app.

## Settings
- **More than one number a day** is off by default.

## Develop
- Test the rules: `node --test`
- Run locally: `python3 -m http.server` and open http://localhost:8000
- After changing any file, increase `VERSION` in `sw.js`.
