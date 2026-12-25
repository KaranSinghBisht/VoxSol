# The 3D phone

The landing page has one phone, drawn with three.js, that goes down the page with the reader. It turns to face each step, breaks into the page's dots while the example speaks, and comes apart to show what keeps the money safe. It is decoration: the canvas and the labels are hidden from screen readers, and the page says everything in its own words.

There is no model file. The body, the parts and the tray are built from lengths in centimetres when the page loads, and the screen, the coins' faces, the check's slip and the shadow are drawn on canvases. Nothing here needs the content policy loosened.

| File                                                                     | What it does                                                                                                                                      |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `phone-stage.tsx`                                                        | The canvas over the whole window. Loads the rest once the page is idle, and marks the page `data-phone="on"`, or `"off"` where it cannot be drawn |
| `phone-slot.tsx`                                                         | The boxes the phone stands in, and the labels around it                                                                                           |
| `layout.ts`, `track.ts`                                                  | Read the page's marks, and work out which two rests the scroll is between                                                                         |
| `director.ts`                                                            | Each picture: catch up with the scroll, the hand and the voice, mix the poses, draw                                                               |
| `pose.ts`                                                                | How it is held at each rest                                                                                                                       |
| `stage.ts`, `studio.ts`, `dots-pass.ts`                                  | The camera and the shadow, the lamps (at night they take the country's colours), and the dots                                                     |
| `rig.ts`, `body.ts`, `layers.ts`, `tray*.ts`, `materials.ts`, `shape.ts` | The phone itself, and the one place that moves its parts                                                                                          |
| `screen-*.ts`                                                            | What its screen shows: listening, the check, sent                                                                                                 |

**What is inside** is not a real phone's insides but what keeps a payment safe, each thing in its own place in a tray (`tray-plan.ts`). The dotted ways are a promise too: the voice, the passkey and the AI's key lead to the check, only the check leads to the coins, and nothing leads to the empty place for a fee. The tests hold it to that.

**To add a stop:** give the part of the page `data-phone-cue="<pose>"` and `data-in="<slot>"`, put a `PhoneSlot` with that name where the phone should stand, and add the pose to `pose.ts`. Cues are taken in the order they come on the page.

**Less motion:** the phone changes place without travelling, its screen shows whole states, and nothing loops.

**Where it cannot be drawn** (no WebGL, or the browser takes it away), the pictures in `public/phone` stand in. Take them again after changing how the phone looks: they are the page's own canvas at its rests, on a clear background, 1.08 times the size the phone is fitted to (`HeroStill` in `home/landing-hero.tsx` counts on that).

**The screen must stay honest.** It shows the words and the order of the real check, with the example's made-up figures, and "Sent" only after Approve is pressed.
