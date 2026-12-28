# AP Chem Lab Bench

Three AP Chemistry simulations (Units 8 and 9) in one page. No install or build step.

Open `index.html` in a browser, or serve this folder locally (for example `python -m http.server`).

## Titration and buffers

- Titrate strong or weak acids with NaOH, or strong or weak bases with HCl, one drop at a time or with the stopcock open.
- The pH curve draws as you go. One particle window shows the flask, including the HA / A⁻ (or B / BH⁺) ratio. The other shows the titrant in the burette, and its particle count follows the burette concentration.
- After you stop, Play and the timeline replay the titration, including the flask color. The magnifying glass zooms in on the burette meniscus and the volume left.
- Changing the burette concentration during a titration does not reset the run. A note explains that earlier additions stay and later additions use the new concentration.
- Half-equivalence (pH = pKa), equivalence, and the buffer region are marked on the curve.
- Indicators (phenolphthalein, bromothymol blue, methyl red) change the flask color, with feedback on whether the choice fits the titration.
- "Show the math" works each region the AP way: ICE table, stoichiometry plus Henderson–Hasselbalch, and Kb at equivalence.
- Practice mode: unknown concentration and/or unknown Ka, with answer checking.
- Buffer challenge: add strong acid or base to a buffer and to pure water side by side, and watch the buffer's capacity run out.

## Spectrophotometry (Beer's law)

- Choose a colored solution, calibrate with a blank, scan the spectrum to find λmax, and tune the wavelength.
- Make standards by dilution (M₁V₁ = M₂V₂), record absorbances, and build a calibration curve with a best-fit line and R².
- Find an unknown concentration (optionally a diluted unknown), with answer checking.
- Common lab errors: not calibrating, the wrong wavelength, fingerprints on the cuvette, and absorbance too high.

## Electrochemical cells

- Galvanic cells: choose any two metals and their ion concentrations. Read the voltmeter, or switch to a light bulb so current flows, electrodes change mass, and the cell eventually dies.
- Electrolytic cells: a power supply forces the nonspontaneous reaction. It must exceed the minimum voltage, and a timed run lets you check AP-style q = It mass problems.
- Half-reactions, cell notation, E°cell, ΔG° = −nFE°, K, and Q are shown, along with a standard reduction potential table.
- Concentration cells: choose the same metal on both sides.
- Practice mode hides the answers so you can predict E°cell and the mass change.

Calculations use exact equilibrium (charge balance) for pH, standard 25 °C data from the AP tables, and the Nernst equation for nonstandard cells. On the AP exam, only the direction of a Nernst change is tested.
