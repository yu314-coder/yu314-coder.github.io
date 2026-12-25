# Graphs of the TrackFormer page

Writes the Results section of `trackformer.html`: its html, its styles and its script. Every number in it comes from the
model folder's benchmark files; none is typed by hand.

```
export TF_MODEL=<model folder>  TF_WORK=<any work folder>
python3 collect.py                  # reads the model folder, writes three small files into $TF_WORK (needs numpy, about 10 s)
python3 gen_figs.py                 # -> trackformer.html
python3 gen_figs.py --parts DIR     # -> DIR/results.html, results.css, results.js; the page is not touched
```

| file | what it is |
|---|---|
| `collect.py` | `wp.json`: storm by storm and day by day, Western Pacific, and why fewer forecasts are left on day five. `starts.json`: where the 1,029 forecasts of the ocean graphs start. `heights.json`: how high 850, 500 and 200 hPa are. It runs the benchmark's own route code and stops when its means differ from `routes_wp.json` |
| `gen_figs.py` | draws every graph, bar and table and writes the text around them |
| `results.css` | the styles of the section, all classes begin with `tfp-r` |
| `results.js` | the readout (pointer, arrow keys, a tap or a finger that rests; a finger that swipes only scrolls), the switch "by storm / by forecast", the count over rows to swipe, drawing once when a graph is first seen, but not in passing when the page runs to a chapter |

`gen_figs.py` replaces three marked places of the page: the html between `<!-- Results -->` and `<!-- Use and limits -->`, the
styles between `/* results.css: start */` and `/* results.css: end */`, the script between `/* results.js: start */` and
`/* results.js: end */`. It stops when a mark is missing or stands there twice. Change `results.css` and `results.js` here, not
in the page: the next run would overwrite the page.

- Every statement of the text ("lowest on every day", "ahead from +54 h", ...) is asserted against the data, so a new benchmark
  that no longer supports a sentence stops the script instead of leaving a wrong claim on the page.
- "Ahead" and "behind" are per cent of the value of GFS: TrackFormer / GFS - 1, with the sign turned for hit scores, where more is
  better. A row is the mean of the five days (typhoon routes: of all twenty steps, or the last one alone), and the per cent comes
  from the means before they are rounded: 35.8 against 31.8 is 12 %. In `results.css` `--m` is the place of GFS and `--u` the
  width of one per cent; the script stops when a row does not fit.
- TrackFormer has two rain maps. `1.4` in `summary.json` is the expected rain, a smooth map: the error is that of this one.
  `1.4 realistic` has light and heavy rain as in nature: the hit scores and the mean rain are those of this one. The text says
  that neither map does both.
- Typhoon graphs count each storm once, as the score page of the live site does; the graphs of every ocean count each forecast
  once. Every place with route errors says which of the two it is. The switch and the table show both for the typhoons.
- A graph is an SVG for the lines and html for all words, numbers and marks. It fits every width and its text never shrinks.
  Without the script everything is visible; only the readout, the switch and the count are missing.
- `nums()` writes the numbers of one graph as a small table, `tabs()` puts several side by side, `how()` puts them with a text
  under "How it was measured, and all numbers". The tables are small so that none has to be swiped on a phone.
- Letters: the section holds with 16 to 24 px as the browser's normal size, on phones and on wide windows. So limits for small
  phones are written in em, the columns of the small tables grow with their words, and words in narrow boxes stop growing at a
  size in px (`min(.8rem,14.5px)`). Keep that when a box gets a new word.
- Two classes show a thing in one kind of window only: `ph` on phones (under 768 px), `wd` on wider ones. Their rule is the last
  line of `results.css` and has to stay there. `end` puts a legend on the line of the fold below it, but only where the section is
  wider than `--room`; `long` needs more room.
- The styles use the page's own variables (`--c14` blue, `--cg` orange, `--cm` lilac, `--co` white, `--ink*`, `--line*`, `--gap`,
  `--sec`) and its classes `.container`, `.tfp-sec`, `.tfp-seg`, `.eyebrow`, `.reveal` and `.visually-hidden`.
- Blue and violet are close for some colour-blind readers. So every model has its own mark (round dot, square, diamond), its
  numbers stand at the ends of the lines, and TrackFormer's line is thicker. Keep that when colours change.
- The section needs `assets/img/trackformer14/world-rain.webp` and `world-rain-1000.webp`, made by
  `scripts/trackformer14_page/maps.py`. When that picture changes, change the date in its caption here.
- There is no test of 1.4 season by season since 1980, so the page has a graph for every ocean instead.
