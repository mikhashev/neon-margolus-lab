## Summary
<!-- Describe what this PR changes, fixes, or discovers. -->

## Related Issue
<!-- Closes #... -->

## Checklist (Humans & AI Agents)
- [ ] All code, comments, documentation, and API errors are in **English**.
- [ ] `src/core/` has zero Three.js or DOM imports.
- [ ] UI localization keys in `src/i18n/translations.ts` retain 100% parity across `en`, `ru`, and `zh` (if UI changed).
- [ ] `public/agent-protocol.json` and `public/llms.txt` are updated (if Agent API changed).
- [ ] Added or updated Vitest unit tests in `tests/`.
- [ ] `npm test` passes locally with 0 failures.
- [ ] `npm run build` (`tsc --noEmit && vite build`) passes locally with 0 errors.
