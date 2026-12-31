---
"@fluxvita/saveslot": patch
"@fluxvita/saveslot-ui": patch
---

An Artifact page that is open now shows what new data changed. A number moves to its new value, with how much it changed beside its label. A goal's bar moves to its new length, and text with a changed value in it fades in. Each has a tint for a moment, and the line with the time says "Just updated". What came in while the page was in the background is marked when you look at it again. With reduced motion, nothing moves and the tint keeps still. A check that finds the same data no longer says so, unless you refresh by hand. A page that uses the components can set the tint with `--ssui-arrival`.
