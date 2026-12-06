# Build guide pictures

Scripts that made `web-v2/app/buildguide/steps/*.webp` and `web-v2/app/buildguide/parts/*.webp`
from the MARC "Demo Robot - MA321 + MX120 Build Guide.pdf" (42 pages, one picture per page).
They are one-off tools with paths under /tmp; run them in this order:

1. `pdftoppm -r 150 -jpeg guide.pdf /tmp/pdf/hi` (pages as hi-01.jpg … hi-42.jpg)
2. copy `steps.json` to /tmp/proc/ (the part list per step; the app's copy is `web-v2/app/buildguide/guide.js`)
3. `python3 cut.py`: removes each page's light-blue parts box, crops the picture, saves steps/NN.webp
   and the parts box as /tmp/out/call/NN.png. Page 4 holds steps 4 and 5, so step k >= 6 is page k-1.
4. `python3 seg.py`: splits every parts box into its parts and checks the count against steps.json
5. `python3 icons.py`: one picture per part, label ("2x") removed, saved as parts/<key>.webp
