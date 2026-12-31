# Changelog

## Unreleased

### Tasks
- **A task can be private or for one group.** "Who can see it" in the New task dialog and on the task offers Private, Group, Lab team and Everyone. A task tied to a sample, order or worksheet is always for the lab team.
- **Tasks have a Review status.** A task handed back for review shows a "Needs from you" line with the one thing its person has to do.
- **A task can be renamed.** Its raiser, its assignee or an admin clicks the pencil beside the title.
- **The Tasks page opens on Waiting on me.** "Assigned to me" there is now three tabs: Waiting on me (tasks in review), To do, and later With my AI. Waiting on me and To do show how many tasks they hold.
- **The "AI do it" switch is built and stays hidden** until personal AI connections ship.
- **Every existing task stays visible to the lab team exactly as before.**

## v1.67.0 - 2026-12-28

### Order Dashboard
- **The dashboard leads with samples that are late or close to their SLA.** SLA At Risk replaces Outstanding Orders. It covers every open sample received in the last 30 days, worst first, with the tests each one is waiting on.
- **Samples open more than 30 days have their own section.** It is closed until you click it, and its count always shows.
- **New cards:** Late, At risk, Ready to publish, and On time for the last 30 days against the 30 before.
- **Needs attention** lists failed orders, failed scheduled publishes, and samples on hold or waiting on the customer.
- **New customers by month** is added. Recent orders and the 14-day chart stay.

### Performance
- **Ready to Publish and the dashboard share one load of the sample data each minute.** Browsers that ask at the same moment now wait for the same load instead of each starting their own.

## v1.66.1 - 2026-12-15

### COA
- **Variance certificates keep their per-vial results when a peptide is renamed.** The results were filed under the name from before the rename, so the certificate could not find them.
- **The variance screen agrees with the certificate after a rename.** An older identity result that holds the previous peptide name no longer shows as not conforming.

### Build
- **Five backend packages are pinned to the versions production runs.** A rebuild would otherwise have picked up newer ones without review. Nothing a user sees changes.

## v1.66.0 - 2026-12-10

### Lab tools
- **AccuMol predicts NMR.** A new NMR button opens a panel under the drawing with predicted 1H, 13C, HSQC, COSY, TOCSY and HMBC spectra for the selected structure, in a choice of solvents. The values are estimates for an unstructured peptide; the panel says so and lists its sources.
- **A measured Bruker spectrum can be laid under the prediction.** "Open Bruker data" in the NMR panel takes an experiment folder or a .zip. The files are read in the browser; nothing is uploaded.
- **AccuMol has a ring tool**, and it now starts on a blank page. The examples are in the Library menu.

## v1.65.0 - 2026-12-10

### Lab tools
- **AccuMol is in the sidebar.** AccuMark Tools has a new AccuMol item. It opens Josh's peptide structure and mass tool in a new tab: type a sequence or paste a SMILES and it draws the structure and gives the formula, the monoisotopic and average mass, the charge states and the isotope pattern. It runs entirely in the browser and saves nothing to Accu-Mk1.

## v1.64.1 - 2026-12-08

### Build
- **The backend's event-loop library is pinned to the version production ran before 1.64.0.** The 1.64.0 build picked up uvloop 0.24.0 over 0.23.0 without review. Nothing a user sees changes.

## v1.64.0 - 2026-12-08

### COA
- **The HPLC profile's method, prep, basis note and footnotes now reach the certificate.** Accu-Mk1 sends the text of the sample's HPLC analysis profile with every Generate COA, and the COA builder prints it on page 1 under the Identity / Quantity / Purity rows (single and blend) and on the digital COA. A profile with no text changes nothing.
- **Saving the HPLC profile refuses text that cannot fit page 1.** Eight lines fit. A longer text is refused at the save with a message that says how many lines it needs, so it can no longer block Generate COA later.

## v1.63.0 - 2026-12-07

### Orders
- **The sample page shows what the website order was charged.** Order Details has two new rows: "Charged (sample)", what this sample's order lines came to after discount codes (with the before-discount amount struck through when they differ), and "Order total", the whole order as charged, with any discount code. Every user can see them. They appear only on orders placed after the website starts sending the amounts; older orders show neither row. The amounts are as charged when the order was placed, so a later refund is not shown.

## v1.62.0 - 2026-12-07

### Website order builder
These support the new order builder on the website. Nothing changes for today's orders until the website's switch is turned on.
- **Sample Forms can ask for a liquid quantity.** Settings, Sample Forms has a new "Ask for liquid quantity" box. A customer who picks that form on the website is asked for the quantity in mL, and the sample page shows "Liquid quantity" when one was given.
- **A COA display alias can be offered on the website.** In Peptide Config, Aliases, each alias has a "Show on website" switch and an optional customer limit. Every existing alias starts off. Removing the last customer from a limited alias takes it off the website; it never opens it to every customer.
- **Builder orders arrive with the customer's picks.** A sample ordered in the builder is created with its form, liquid quantity and COA name already set. The lab can still change them. A bad value from the website is ignored and the sample is still created.

### PCR worksheet
- **The samples list sorts by its columns, and the plate follows.** Order #, Sample ID, Sample identity, Received, Due and Priority are clickable headers. Print, Preview and the QuantStudio and CSV exports use the same order, and the sort is shared so every analyst sees the plate that will print. This replaces the "Order wells by order #" checkbox; Order # stays the default. After a print, locked wells stay put and a sort moves only the unlocked samples.
## v1.61.2 - 2026-12-03

### Stability
- **Generate COA no longer freezes Mk1 for everyone.** On a busy sample page, Generate COA (and Regen Primary, the regular child certificate and per-vial certificates) could stall the whole app for 30 seconds, then show errors on flags and other pages. The order lookup and certificate assembly now run off the main request loop, so other pages keep working while a certificate builds.
- **The HPLC analysis history list loads only what it shows.** It used to read every stored run in full, raw injection data included, which pushed the server's memory from about 1 GB to almost 5 GB on one large request. It now reads just the listed columns, and a page is capped at 1,000 rows.

## v1.61.1 - 2026-12-01

### Native samples
- **Relabel works after a retest.** When a customer mislabels a peptide and the bench catches it with a failed identity and retests, the Relabel button now moves the slot to the right peptide instead of saying "retest/retract first" forever. The old runs keep their old label as history. This also covers a first run that was already promoted, once the parent rows are retested. A slot whose retest copy was rejected or retracted still blocks, because the old run is the current result again.
- **Superseded runs can no longer be promoted.** A row replaced by a live retest is refused by Promote; promote the retest row instead. In the vial table, native retest chains stay grouped by slot after a relabel, so the old rows no longer show as current "Ready to Promote" rows.

## v1.61.0 - 2026-11-24

### Additional COAs
- **Admins can set a lot and photo override on one additional COA.** The additional COA card on the sample page has a new override block: a lot that prints on that COA only, and a photo URL (a JPG or PNG in our WordPress media library). It takes effect on the next Regen. Everyone else sees the values read-only once one is set. This is an exception to the COA display policy, so each use needs sign-off.

## v1.60.0 - 2026-11-11

### Customer Insights
- **A new Top customers tab.** It sits between At risk and New customers and lists every customer ranked by paid spend in the period picked at the top of the page, with a sortable "Period spend" column. It follows the "Exclude launch accounts" switch. Customers with no spend in the period sit at the bottom of the list.

## v1.59.0 - 2026-11-10

### À la carte orders (tests with no HPLC panel)
- **A sample ordered with tests only now gets a certificate.** When a native-born sample's order carries no HPLC and no Bac Water primary, Mk1 asks COABuilder for the no-HPLC page: the tests print as native sections and no chromatogram is required. Nothing changes for a sample with an HPLC or Bac Water primary. A prod recount on 2026-11-10 (1,187 native samples) found no existing sample that starts certifying this way.
- **A certificate still in review cannot be published.** An à la carte certificate whose overall status is IN REVIEW (a deferred section, for example USP 71 before sign-off) is refused at publish until the section is signed off and the certificate regenerated.
- **MEASURED is its own status.** A certificate whose every result is informational (pH, vial vacuum) reads MEASURED. Reports count it as neither conforming nor failed, and Re-sync writes its reporting row the way the Integration Service does.
- **The sample list reads right for these samples.** The Assigned column shows the vials' own roles when no vial carries the parent's role, and the Analytes column prints the bare peptide name when no HPLC was ordered.
- Fentanyl, pH and vial vacuum share one sample vial when the order has no primary vial. This is catalog ride-list data, applied on prod on 2026-11-10.

### Flags
- v1.58.1 (flag threads show the date on every comment and event, PR #358) is now on master and ships with this frontend. So does the "Retested" label in the row history that v1.58.2 announced.

## v1.58.4 - 2026-11-10

### Endotoxin worksheets
- **A retest claims only its own new row.** The claim added in v1.58.3 reached every analysis on the vial in the same department, so it could change the analyst on a Sterility PCR row or on the run being retested. It now touches the new retest row and nothing else. Backend-only release.

## v1.58.3 - 2026-11-09

### Endotoxin worksheets
- **A retested vial's new row is claimed by the worksheet it sits on.** After a retest the new row used to sit unassigned with no analyst, even though its worksheet was open again. It is now assigned to the worksheet's analyst, the same as a row added to a sheet. Backend-only release.

## v1.58.2 - 2026-11-09

### Endotoxin worksheets
- **Retesting an endotoxin vial gives its worksheet row back to the bench.** If the worksheet was already completed it goes back to open, so the re-run can be entered and promoted; complete it again when done. The first reading moves into the row's history with its Made and Ran ticks. An open worksheet stays open, and no other row changes: a promoted row that was not retested keeps its final prep.
- Backend-only release. The "Retested" label in the row history ships with the next frontend release; until then the entry reads "override". v1.58.1 (flag thread dates, frontend only) is live on prod from PR #358 and is not on master yet.

## v1.58.1 - 2026-11-06

### Flags
- **Flag threads show the date on every comment and event.** A comment used to read only "1:35 PM", so one from last week looked the same as one from today. It now reads "Nov 3, 1:35 PM", with the year added for anything outside the current year. The "raised this" and "assigned to" lines show the date too.

## v1.58.0 - 2026-11-05

### Bacteriostatic Water native-born
- **New Bac Water orders can be born in Mk1, with no SENAITE AR.** The native services `PH-BW`, `BENZYL-ALCOHOL-BW` and `FILL-VOLUME-BW` and the profile `bacteriostatic-water-panel` are seeded. Nothing changes until WordPress puts that profile key on the Bac Water Panel row; the profile itself stays inactive.
- **Native BW samples get `BW-` ids from 1000,** minted from the ordered profile key, never from a title. A BW retest takes its prefix from the sample it retests.
- **The panel seeds on the S01 vial at check-in** and goes through promote and verify like every native family.
- **The COA prints native BW results on page 1** under the legacy keywords, with Mk1's specification and conforms.
- A legacy `bac_water_panel` retest carries the native panel key, the same as HPLC.

### AI chat (admin only, off until a provider is set up)
- **A chat button on every Mk1 page opens a side panel to a Hermes agent over ACP.** Settings gets an ACP Providers page; the first provider is Jarvis, admin only. Agent approvals show up as cards in the chat.
- Nothing appears until an admin adds and enables a provider, and Jarvis also needs Mk1's key on its host, which is a separate sign-off. Three new tables (`acp_providers`, `ai_chats`, `ai_chat_messages`) are created empty.
- The chat and the ACP Providers page are translated (English, French, Arabic). In Arabic the button and panel stay on the right, clear of the sidebar.

## v1.57.0 - 2026-11-05

### HGH quantity in IU
- **A peptide can print its COA quantity in IU from a date we choose.** The peptide flyout's Aliases tab has a new COA Quantity in IU section with a factor and a cutoff. Samples ordered from the cutoff forward print IU on page 1, the variance page and per-vial certificates. The lab keeps entering mg, stored results stay mg, and spec is still judged on the mg.
- **Nothing changes until both fields are set on a peptide.** They can be changed or cleared until the cutoff passes, and then they lock.
- **Sample details, receiving and the prep wizard read the declared amount as IU on those samples,** and prep divides it back to mg.

## v1.56.1 - 2026-10-30

### Flags and Tasks
- **A screenshot in a flag comment opens full screen.** Clicking the image used to show it inside the message area; now it covers the whole window. Escape closes the image and leaves the thread open. Images in document comments work the same way.
- **The top bar has a Tasks button** between Worksheets and Flags. It opens the Tasks page. Flags still opens the flyout and keeps its counts.

## v1.56.0 - 2026-10-30

### Tasks: a full page for your flags
- **Tasks is a new sidebar item for everyone.** It is the flags flyout as a full page, with the same tabs (Assigned to me, Raised by me, Watching, All open, Unread, Activity) laid out as a table: Item, Type, Title, Assignee, Status, Due, Last activity and Created.
- **Sort by a column and drag a column edge to resize it.** The tab, the sort and the widths are saved to your account, so the page looks the way you left it on the next visit and on another computer.
- **A task opens in the flyout you already know**, and closing it leaves you on the Tasks page.
- **A Slack flag link whose item can't be opened now lands on the Tasks page** with the thread open, instead of the Orders dashboard.

### Flags: copy a link, paste a screenshot
- **Every flag has a "Copy link to this flag" button.** The link opens the Tasks page with that flag's thread open. From the desktop app it copies the web app link.
- **Pasting a screenshot into a flag comment works on the live site now.** Before this, a pasted image never saved in production: storage refused the upload and the error was swallowed, so nothing happened. Uploads now go where the server is allowed to write, and an image that can't attach shows "Image didn't attach" with the reason. Images in document comments use the same storage and are fixed too.

## v1.55.0 - 2026-10-28

Needs COA Builder 2.35.6 (deployed first, 2026-10-28).

### Sample forms: record what a sample physically is
- **Check-in records each sample's dosage form**: Lyophilized Powder, Reconstituted Solution, Pen, Nasal Spray, and more. The Receive Wizard header has a Form picker preset to the default, and the Sample Info card on the sample page shows the form and can change it. Peptide-type samples only; Bac Water gets no form. Existing peptide samples start as Lyophilized Powder.
- **Settings → Sample Forms manages the list**: add a form, rename it, reorder it, pick the default and an icon, or retire it (forms are never deleted).
- **Each sample's form icon shows next to its id** on Order Status, the customer status page, the vial board and the COA Explorer, with the form name on hover. The certificate does not print the form.

### Specs and the bench: a form can carry its own rules
- **The spec editor has a Form tier.** Precedence is Peptide, then Form, then product type, then All, per unit, so a nasal spray can have its own heavy-metal rules, unit and LOQ.
- **A report-only rule can carry an LOQ.** At or below it the COA prints `< 0.5` (the LOQ), the LOQ column shows, and there is no pass/fail verdict.
- **The bench presets the result unit from the form's rule**, with a dropdown to change it. A unit no rule or catalog entry allows is refused.
- **A result in a unit the form's rules don't cover stops the certificate** with "has no active spec", instead of falling back to the injectable pass/fail. Re-enter it in the form's unit, or file the form rule in that unit too.
- **A section's basis note is left off only when every row is a form's report-only rule** (nasal heavy metals). Sections that are report-only for every sample, like the vial vacuum test, keep their note.

### Sample page header
- Form and Priority moved into the Sample Info card; the read-source badge and override moved into the admin registry panel.
- The vial photo sits on the right across the whole header, Flag and Watch follow Actions, and two buttons are shorter: "Sub-Samples" and "Variance".

## v1.54.0 - 2026-10-27

### Endotoxin: set the reader up from Mk1
- **A "Reader CSV" button on 2 mL worksheets writes the EndoScan-V Sample Database file**, so a run planned in Mk1 no longer has to be keyed into the instrument by hand or exported from a second tool. Every prep number comes from Mk1's own prep check and dilution plan, and the rows come from the same document the bench sheet prints, so the file and the worksheet cannot disagree.
- **A row the reader could not be set up for is named rather than written wrong.** A duplicate vial ID, a liquid vial with no volume typed, or a dilution that cannot be made as typed is listed in a message instead of going into the file.
- **The exported limit is never above the real cut.** It is rounded down to the digits written, so the instrument can only ever be stricter than Mk1, never laxer: a false fail costs a re-run, a false pass would ship. This is a deliberate difference from the tool it replaces, which rounds to nearest.
- Blends go out under the lab's nickname (KLOW, GLOW), and a long name is cut to the 40 characters the importer accepts, measured as the file will carry it rather than as it arrives.

### Endotoxin: two fixes from the bench
- **The water cell no longer carries over when a row's Form changes.** Typing a liquid vial's own volume and then switching the row to lyophilized left that volume in place, so the prep was figured on the customer's water instead of the standard reconstitution, and the same the other way round.
- **A typed reading the reader replaces is kept in the row's history.** The import already refuses to overwrite a reading silently, so a replace is always deliberate, but the typed value was then lost unless the cartridge happened to move with it. Only the cartridge-moved rows still raise the override audit entry.

## v1.53.0 - 2026-10-27

### Endotoxin: a ">" reading is reported instead of re-run
- **The bench can record a ">" reading now**, and so can a reader import. Before this a ">" could not be parsed at all: typing one was refused, and an imported one sat on the row as text with no verdict.
- **A ">" is judged as "at least this much".** The reading is above the cartridge's top standard, so the number is a floor. A floor that already reaches the limit fails the vial whatever the true value is; a floor under the limit proves nothing and is refused rather than guessed. A ">" can never read as a pass.
- **A definitive ">" failure now reaches the certificate**, printing for example `> 2500` and marking the result non-conforming. A vial known to hold at least the limit no longer has to be re-run at a higher dilution before anything can be reported.
- A floor below the limit is still refused, on the worksheet and on the server, with the same wording in both places.

### Endotoxin: a prep rule can set the reconstitution water
- **A rule line can prescribe the reconstitution water** for products that need more than the standard 2 mL, so the bench does not have to remember which. Blank keeps the method's standard, and what the analyst types on the row still wins.
- **Powder only.** A liquid vial arrived reconstituted, so its volume is what the customer sent rather than a prep choice: neither a rule's water nor the standard is ever put in one. Bacteriostatic water is never ruled either.
- **The water multiplies into both the reported value and the LOQ**, so a 3 mL line moves every number on the rows it touches. Existing rules are unaffected, because the field starts blank everywhere.
- **The printed bench sheet marks a ruled volume**, underlined and with an "R", so a tech working from the paper adds the right amount. Before this a ruled 3 mL printed unmarked under a legend reading "2 mL, underlined where a sample was given its own".
- A row's prep history now keeps the water the run used, so Re-apply and the history view rebuild a past run with the volume it actually had.

### COAs: a below-LOQ result prints the number
- **A result at or below the LOQ now prints `< 25` instead of `< LOQ`.** Another lab read the old layout ("< LOQ" in Result, 25 in the LOQ column) as oddly laid out; the result is "< 25 EU/vial". Endotoxin and heavy metals alike, and the verdict still judges the raw number.
- Published COAs keep their stored text until they are regenerated.

### Bench sheet: the summary agrees with the rows
- **The "Off the standard" tile counts exactly what the rows underline.** It used to miss a volume a rule set, and to count both a liquid vial's customer volume and a powder typed at exactly the standard, neither of which the rows mark.

## v1.52.3 - 2026-10-23

### Sample COAs on non-variance samples use the chromatogram on the sample page
- **Generate COA works again when the chromatogram CSV was uploaded on the sample page** without picking a vial. 1.52.1 stopped these with "No chromatogram is linked to core vial" (P-5556). A sample with no variance vials has one HPLC vial, so a sample-level file can only be that vial's; the sample COA now uses it, and the same for the photo.
- The core vial's own linked chromatogram and photo still win when they exist. Variance lots keep the strict rule: only the core vial's own media.

## v1.52.2 - 2026-10-23

### Generate Per-Vial COAs never publishes
- **The button only makes drafts now**, even when the sample COA is already published. In 1.52.0 it sent the new vial COAs straight to the customer in that case. Preview them with the PDF button; they go out with the next Publish or Regen & Republish.

## v1.52.1 - 2026-10-23

### Fix: a COA uses only its own vial's chromatogram and photo
- **The sample COA reads only the core HPLC vial.** Its chromatogram and photo come from the core vial: one filed for that vial, or the vial's own HPLC trace or check-in photo. It no longer falls back to an unlabelled upload on the sample or to another vial's file.
- **Missing means stop, not guess.** When the core vial has neither, generating the COA stops with a message naming the vial and how to fix it, instead of printing another file or no chromatogram.
- Samples with no HPLC vial (micro-only) are unchanged.

## v1.52.0 - 2026-10-23

### Fix: customers get the Analyzing email when HPLC prep starts
- **Starting an HPLC sample prep on a vial now moves the order to Analyzing.** HPLC-only native samples never go on a worksheet, and a worksheet add was the only thing that sent Analyzing, so since 09-22 about two thirds of native orders went from Sample Received straight to Under Review with no "Analysis in progress" email. Creating a vial prep session now tells the Integration Service, the same way adding to a worksheet does. Standards preps do not notify, and an order already past Analyzing is unchanged.

### Per-vial COAs carry each vial's own results
- **A vial COA now shows every test run on that vial.** Besides its own HPLC figures, each per-vial certificate carries the other results the lab promoted from that vial (for example endotoxin on the vial it was run on). Results from other vials are left off.
- **Only used vials get a certificate.** Every vial is checked; a vial with no results gets none.
- **Vials without HPLC are listed, not generated yet.** A certificate with no HPLC results needs a COA Builder change that is still being designed, so such a vial is named in the result instead of failing the run.
- **No more Core COA for variance lots.** The sample COA already carries everything the Core COA had; new generates and regenerates no longer produce one. Existing Core COAs are unchanged.
- **Regen & Republish refreshes the vial COAs too.** They are regenerated and published with the new sample COA.
- **Generate Per-Vial COAs publishes them when the sample COA is already published**, and is refused for samples that are not variance lots.
- **Publish refuses a stale draft.** If the draft that would be published is older than the published COA, Publish stops and says so.

### Flags: past flags show on the Flag button and in its history
- **The "N past" chip beside the Flag button now appears** once a flag on that item has been resolved; before, it never showed on a real page.
- **Clicking it opens that item's full flag history**, every status, instead of an empty list filtered to open flags.
- Board side panels and the endotoxin worksheet still show open flags only.

### COA console: native-born samples no longer show SENAITE steps
- **Generate and Publish consoles name the real last step.** For a sample born in Mk1 the generate console ends with "Recording in sample registry" instead of "Attaching to SENAITE", and the publish console ends with "Updating sample registry" instead of "SENAITE transition"; the backend already skipped the SENAITE attach and transition for those samples. SENAITE-born samples keep the SENAITE labels in both read modes. Labels only; step ids and timings are unchanged.

## v1.51.0 - 2026-10-21

### Customer Insights: segments instead of a cohort tab
- **The re-order cohort grid is back beside the revenue chart**, where it was before 1.50.0.
- **New Segments tab.** Customers are classed on their last 12 months: Key accounts ($10K or more paid), Growth ($2.5K to $10K), Regular (under $2.5K with 2 or more testing orders) and Trial (0 or 1 testing order). Each tile shows how many customers, their share of revenue and their median orders and samples; click one to list its customers, with the same CRM and support columns as the other lists.

## v1.50.0 - 2026-10-20

### Customer Insights: at-risk, new customers and cohorts in one place
- **Three tabs replace the at-risk card.** At risk is unchanged. New customers lists everyone whose first testing order fell in the selected period, biggest lifetime spend first. Cohorts shows the full 12-month re-order grid; click a cohort to see its customers, or a cell to see who came back that month.
- **Last CRM and last support contact on every list.** Admins see the last human email or call from Close (sequence and bulk sends do not count); admins and Plain seat holders see the last support thread. Click either to open that tab on the customer.
- **Back from a customer returns to Insights** when that is where you came from, on the same tab and selection.
- **Exclude launch accounts moved to the page header**, and now applies to New customers too.
- **CRM tab:** sequence, bulk and AI-agent emails now sit behind "include automated". The AI review tab's CRM tool, like the CRM tab, no longer sees sequence and bulk sends.

## v1.49.6 - 2026-10-20

### Per-vial COAs: PDF preview
- **Each per-vial COA card has a PDF button.** Open a vial certificate's PDF from Sample Details to check it before Publish, the same way the sample COA cards already do.

## v1.49.5 - 2026-10-20

### Change: Generate Per-Vial COAs regenerates every vial
- **Every run makes fresh per-vial COAs.** Generate Per-Vial COAs no longer skips vials that already have a COA. It mints a new draft for every vial each time, and the Integration Service (1.0.37) retires that vial's previous draft, so only one draft per vial stays live. Published vial COAs are unchanged until the next Publish. The message now reads "Regenerated N per-vial COA(s)".

## v1.49.4 - 2026-10-20

### Fix: per-vial COAs print their own vial photo
- **Each vial certificate shows its own vial.** On a variance lot, every per-vial COA printed vial 1's photo. A vial certificate now uses only a photo filed for that vial, and when none is filed it takes the vial's own check-in photo and files it. A vial with no photo on file is skipped with a message naming the vial, rather than borrowing a sibling's.
- **The sample COA never borrows a variance vial's photo.** When the core vial has no filed photo, regenerating the sample COA files the core vial's own check-in photo first, and otherwise falls back only to photos not tied to another vial.

## v1.49.3 - 2026-10-19

### Fix: per-vial COAs on samples born in Mk1
- **A pushed chromatogram now records which vial it came from.** On samples born in Mk1, pushing a vial's chromatogram did not note the vial, so the per-vial COAs quietly did not generate. It now records the vial, the same way SENAITE-born samples already did. Chromatograms pushed before this release are repaired by a one-time backfill at deploy.
- **A vial without a pushed chromatogram uses its own trace.** When a per-vial COA is generated and no chromatogram was pushed for that vial, Mk1 now takes the trace from that vial's own HPLC analysis and files it as the vial's chromatogram, instead of skipping the vial's COA. A vial whose analysis holds no trace is still skipped, and a sibling vial's trace is never used.
- **The sample COA never borrows a variance vial's trace.** When the core vial has no filed chromatogram, regenerating the sample COA now files the core vial's own trace first, and otherwise falls back only to chromatograms not tied to another vial.

## v1.49.2 - 2026-10-16

### Re-test: HPLC on samples ordered before the HPLC switch
- **Verified HPLC can be carried.** On a sample ordered before September 22, the Re-test dialog showed verified HPLC as "Not verified" and would not carry it. It now reads the HPLC results the lab verified in Mk1 and carries them to the new sample.
- **A carry is complete or refused.** If any HPLC line is only in SENAITE, or is being re-run, the carry is refused and the dialog names the line, so a re-test COA never drops a result.
- **Re-testing HPLC creates the HPLC lines.** Re-testing HPLC on such a sample now gives the new sample its HPLC lines; before, it got none.
- **Clearer reasons.** When something cannot be carried, the dialog says why, and the Retesting tag shows on the HPLC lines.

## v1.49.1 - 2026-10-15

### Fixes: inbox, reader import, worksheet links
- **Open vials on a partially published sample show in the inbox.** When a sample's first COA is published while an add-on test (such as endotoxin) is still open, the sample is "Partially Published". Its open vials now appear in the worksheet inbox. Before, they never did.
- **The endotoxin reader import reads either field order.** It finds the Sample ID in whichever of the reader's typed fields holds one, so an export with the Sample ID typed first now matches its worksheet rows.
- **Sample IDs and order numbers are links on the worksheet.** A vial ID opens its sub-sample page, a sample ID opens the sample page, and an order number opens Order Status with that order filled in.

## v1.49.0 - 2026-10-15

### Endotoxin: the 2 mL worksheet, promote, LOD on the COA, and prep rules
- **2 mL Endotoxin worksheet.** A three-box bench flow: prep, dilution and results. It adds a reader import, cartridges as consumables, and a printable bench sheet.
- **Promote to Parent from the worksheet.**
  - Each result carries its LOQ, LOD and LOD unit.
  - Promote checks each value against its LOQ, and the parent lands in "to verify".
  - Peptide endotoxin is judged per vial (0 to 350 EU/vial). Bacteriostatic water stays EU/mL.
- **Unit-aware spec matching.** A result in its service's catalog unit keeps today's spec. A result in another unit is judged only against specs filed in that unit.
- **LOD on the COA.** A profile's COA text can carry `{lod}`, which is filled from the section's results. The profile editor refuses unknown macros.
- **Endotoxin prep rules** (HPLC Automation > Endo prep rules).
  - For each peptide and weight band, a rule sets the default total dilution, step 1 ratio and cartridge.
  - Rows lock to their rule at print, at the first result and at completion.
  - Re-apply moves locked rows onto today's rules. A row that already has a reading moves that reading to its history, to be re-run.
  - Overrides are recorded in the row's history.
- **A promoted endotoxin row is final.** Correct it by retest.
- **Worksheet edits no longer stall the server** while another edit holds the same worksheet.

## v1.48.0 - 2026-10-14

### Planning boards: pull items out of frames
- **Pull an item through its frame edge to pop it out.** Drag it against the edge and it leans toward the pointer; pull about 50 px past the edge and it pops out of the frame and follows the mouse. Let go earlier and it springs back inside. The side panel's Remove from frame button still works, and dropping an item into a frame still adopts it.

## v1.47.1 - 2026-10-13

### Agents can read lab data without a switch
- **Every agent can now read lab data and reports** (samples, analyses, media, flags, reports, COA history): read-only Mk1 data is fine for agents. The switches gate writes only: **Lab tools** lets an agent raise and comment on flags, and **COA publishing** lets it generate and publish COAs (still needs Lab tools).

## v1.47.0 - 2026-10-12

### Flags on Support tickets and CRM items
- **Flag a ticket or a CRM item** from its slide-out on the customer page, and assign it to anyone (for example a tech when a ticket needs lab help). Flagged rows show a flag in the Support and CRM lists.
- **Whoever is on the flag can read that one item**, even without a Plain seat or admin access: the flag's link opens the customer page with the ticket or item open, read-only. Lists and replies keep their usual access.

### Agents get their own Mk1 accounts
- **Settings > Agents (admins):** create a machine user for an AI agent with a username; Mk1 shows its key once. No password, no server change, works on the next request.
- **Least privilege by default:** an agent can read and write documents in the spaces it can see (General plus its groups) and nothing else. **Lab tools** (lab reads, reports, flags) and **COA publishing** are separate switches per agent; COA publishing needs Lab tools.
- **Revoke instantly:** deactivate the agent or rotate its key; the old key stops on the next request. Everything an agent writes is attributed to it.
- Agents never appear in staff lists, cannot log in, and cannot be edited as people.

### Planning boards, slice 4: flags on the board
- **Flag a board.** Editors raise flags on the board itself from the header; board-level flags show in the attention dock and count on the board card. A board with open flags cannot be deleted.
- **Every flag on a board, once.** `GET /api/boards/{slug}/flags` returns the open flags on the board, its items and the entities behind entity items, under the caller's visibility. Frames show blocking and open counts, entity items show an open count, person cards show how many of the board's flags are assigned to them, and board cards show the open count.
- **Attention dock.** With nothing selected, the side panel lists the board's blocking and past-due flags, overdue first, with Locate to centre the item.

### Planning boards, slice 4: canvas live
- **Zoomed out, items show their label only** (below 0.5 zoom); frames keep their title and pills.
- **Cmd+K lists the open board's items**; pick one to centre it.
- **Remove from frame** in the side panel; the item keeps its spot on the canvas (drag it out of the frame's area to keep it out, a drop inside re-adopts it). **Notes resize** from their corner and keep their size.
- **Live boards.** Another editor's change appears on your open board without a reload.

## v1.46.0 - 2026-10-12

### Documents say where they came from
- **Every revision has a Provenance section** in the document viewer and in embedded views: who asked for it, who or what created it, and which system, task and run it came from. Switching revisions shows that revision's own provenance.
- **Each fact says how it was established.** The creator comes from the login or agent token that wrote it. The requester is "verified" only when it is the Mk1 login itself; a name an agent passes on is "supplied". A source system, task or run sent by a caller is "reported". AI customer reviews carry a verified AccuMk1 source because Mk1 made them itself.
- **Editing details never rewrites history.** Retitling, moving or re-describing a document leaves each revision's provenance as it was, and an in-place draft edit adds "Content edited by" instead of crediting the original author with new text.
- Documents from before this release show "not recorded" for anything Mk1 cannot prove; nothing is guessed from old notes.

### Read-only document embeds for Paperclip
- **`/embed.html` shows one pinned revision** inside an allowed site (set by `MK1_EMBED_FRAME_ANCESTORS`, default none). It renders only when the document id, code, revision and content hash all match, signs in with your own Mk1 login, and shows a clear Draft or Retired badge.

## v1.45.2 - 2026-10-11

### Flags
- **You can now tell when an item has had flags before.** If every flag on a sample, vial, worksheet or document is resolved or closed, a small "N past" chip appears next to the Flag button; click it to see the whole history. When there are open flags, the colored flag button also notes how many past ones there are.

## v1.45.1 - 2026-10-11

### Support tickets
- **After you send a reply or note, the conversation scrolls to it.** Only after your own send, so a refresh never moves you while you read.
- **Clearer error when the Plain key is missing a permission.** Instead of "Plain is unavailable", Mk1 now says the key in Settings > Integrations needs the permission added in Plain (for example reply, note, edit or labels).

## v1.45.0 - 2026-10-11

### Support tickets look and work like Plain
- **Two columns:** the conversation on the left and Plain's details sidebar on the right, in Plain's colors (light and dark follow Mk1's theme). The slide-out opens wider and remembers its own width; on a narrow window the details fold behind a Details button.
- **Easier to follow:** team replies, customer messages and internal notes each have their own card, notes say who they are hidden from, automatic replies are collapsed, status and label changes are one-line events, and days are separated. Oldest first, scrolled to the latest.
- **Action bar like Plain's:** Reply (R), Add note (N) and More (mark done, waiting for customer, snooze, back to todo). Esc closes the composer and keeps the draft.
- **Details sidebar:** status in Plain's words (including Waiting for customer), assignee plus additional assignees you can add or remove, priority, labels, tier, the thread fields (WP user, orders, spent, sales rep and the rest), customer details with a link to their WordPress profile, and the customer's other tickets.

## v1.44.0 - 2026-10-10

### Answer and manage support tickets from Mk1
- **Reply to customers from the Support tab.** Open a ticket on the customer page and write back in the composer at the bottom of the slide-out. The reply goes out from your own Plain account, under your name, and asks you to confirm the first time each time you open a ticket. Drafts are kept if you close the slide-out.
- **Internal notes** from the same composer (Note tab). The team sees them in Plain, prefixed with your name.
- **Manage the ticket in place:** mark it Done or back to Todo, snooze it (1 hour, tomorrow morning, next Monday, or a date you pick), assign it, set its priority, and add or remove labels.
- **Your Plain account is your permission.** Anyone whose Mk1 email matches an active Plain user can work tickets, and now sees the Support tab even if they are not an admin.
- **Built not to double-send.** A reply is never sent twice by retrying. If Plain does not confirm a reply, Mk1 checks the ticket and tells you whether it went out before you try again. Every action is recorded, without storing message text.
- Replying needs the new Plain key with reply permission, set in Settings > Integrations.

## v1.43.0 - 2026-10-10

### API keys in Settings
- **New Settings > Integrations page (admins only)** for the Close, Plain and Anthropic API keys. Each row shows where the key comes from (saved in Settings or the server), its last four characters, and who changed it and when, with **Replace**, **Test** and **Use server env**.
- **A new key is tested with the provider before it is saved**, so a typo never takes an integration down, and it takes effect right away with no restart.
- **Keys are encrypted and write-only.** Nobody, admins included, can read a saved key back, and every change and test is recorded.

### Blend results fill themselves
- **When every peptide in a blend has a quantity of 0, blend total and blend purity now fill in as 0 on their own** and lock, instead of waiting to be typed (PB-1062). This replaces the typed entry from 1.42.1. The certificate still prints both as N/A whenever identity fails.
- Verified blend lines with a zero total now stay verified when the parent recalculates.

## v1.42.1 - 2026-10-09

### Blend results you can finish
- **Blend total and blend purity can now be typed when they can't be calculated.** When every peptide in a blend has a quantity of 0 (for example, none was identified), there is nothing to calculate, so these two lines used to sit at Pending with no way to fill them (PB-1062). While they are empty you can now type a value, and once saved they lock again. Whenever the figure can be calculated, the calculated one still replaces anything typed.
- Pairs with COA Builder 2.35.1, which prints blend total and blend purity as N/A on the certificate when any peptide fails identity.

## v1.42.0 - 2026-10-09

### New document look
- **Every new document now looks like the AccuVerify Integration Guide:** Poppins headings, Open Sans text, the teal accent, and the guide's building blocks (numbered steps, colored callouts, cards, checklists, fact rows, button chips). This applies to artifacts, SOPs, reports and AI reviews published from now on; existing documents keep their look until their next revision.
- **AI reviews** use the same look: an "At a glance" card row, severity-colored callouts, shortfalls grouped by theme, a next-steps checklist, and links to every source.

## v1.41.0 - 2026-10-09

### AI review becomes a document
- **AI reviews are now documents.** Each review is published to the Documents library in a new "Customer reviews" space (readable by everyone for now): one document per customer, a new revision every time it is regenerated. Comments and annotations work on reviews like any other document.
- **New AI review tab** on the customer page, after Support. It shows a summary bar (sentiment, headline, counts, cost, Generate or Regenerate with live progress, Open in Documents) and the review document itself.
- **Easier to read:** the review opens with a one or two sentence headline, metric cards (lifetime spend and rank, spend change, on-time rate vs the lab, days since the last order), "Needs attention" cards sorted by severity, where we fell short grouped by theme, next steps as a checklist, and what is going well. Links open the Plain ticket, the Close lead, or the sample or order in Mk1.
- **No staff names:** staff names are now removed from reviews before they are published, including citation labels.

## v1.40.0 - 2026-10-08

### AI customer review (admin)
- **An AI review card at the top of the customer page.** Click Generate and an AI agent (Claude Sonnet 5.5) reads the customer's history across Close, Plain and Mk1 (orders, samples, SLA, retests, COA versions) and writes a review: sentiment with its trend, open issues, where we fell short, strengths, and suggested next steps.
- Every finding links to its source: ticket chips open the Support slide-out, Close chips open the CRM slide-out, sample and order chips open the sample or order. Findings that cannot point at something the agent actually read are dropped.
- Findings describe events and process, never individual staff.
- The card shows live progress while the agent works (about a minute), keeps previous reviews in a history menu, and shows the lookups made and the cost of each run.
- On demand only. Admin only. Needs `ANTHROPIC_API_KEY` in the backend env; a daily cap (`AI_REVIEW_DAILY_CAP`, default 50 runs) guards spend.

## v1.39.0 - 2026-10-08

### Customer page slide-outs
- **Resizable:** the Support and CRM side panels have a drag handle on their left edge. Drag to widen or narrow (400 px up to 90% of the window); the width is remembered in your browser for both panels. Double-click the handle to reset; arrow keys nudge it.
- **Newest first:** a Support conversation now opens with the newest message on top. The Newest first / Oldest first button flips it, and your choice is remembered.

## v1.38.0 - 2026-10-08

### Customer Support tab (admin)
- **A Support tab on the customer page**, next to CRM, lists the customer's Plain support tickets: status (Open, Snoozed, Done) with filter chips, priority, labels, assignee, last update and a preview. A red **Waiting on us** badge shows how long the customer has been waiting for a reply.
- Click a ticket to read the whole conversation: emails, website contact-form messages, chat and Slack, plus the team's **internal notes and internal discussions** on an amber card marked Internal. Status, label and assignment changes show as one-line markers. "Open in Plain" jumps to the ticket.
- Read live from Plain and cached for 5 minutes; **Refresh** pulls the latest (once per 10 seconds). If Plain is down the last copy is shown, marked stale.
- Admin only. Needs `PLAIN_API_KEY` in the backend env; without it the tab says Support is not configured.

## v1.37.0 - 2026-10-07

### Customer CRM tab (admin)
- **A CRM tab on the customer page** shows the customer's Close communication log (emails, calls, SMS, meetings) and account notes, newest first and grouped by day, with type chips and Load more. Click any item to read the full email thread, call notes, SMS, meeting or note.
- The customer is matched to Close leads by their account and billing emails. Lead cards show status, owner and open opportunity value.
- Automated order emails (subject `[Accumark Labs]:`) are hidden by default; "Show automated" brings them back.
- Data is read live from Close and cached for 5 minutes; **Refresh** pulls the latest (once per 10 seconds). If Close is down the last copy is shown, marked stale.
- Admin only. Needs `CLOSE_API_KEY` in the backend env; without it the tab says CRM is not configured.

## v1.36.0 - 2026-10-07

### Document spaces
- **Spaces are the first level of the Documents page** and decide who can read what. A company space is readable by every login; a restricted space only by the user groups you grant. General is seeded and every existing document now lives in it.
- The document list, search, the document routes and the document flag threads answer 404 for a document the caller cannot see, exactly as for a missing one. Comments, attachments, the comment index and export, and in-place content edits honour the same gate.
- Admins create and grant spaces in Settings > Documents, and move a document (every revision together) from Edit details. The publish skill and labmanager-mcp take a `space`; agent tokens may carry a space allow-list (`name:token:slug+slug`, absent = General only).

### Document annotations
- **Comments on documents.** Any login or named agent token can leave numbered comments and suggestions anchored to a passage, reply one level deep, label them, resolve or reopen them, attach images, and export a document's thread as Markdown. Comments live on the document code, so they follow it across revisions. A cross-document index (`GET /api/documents/comments`) serves agents and the inbox.
- **Annotations in the viewer** (plannotator v0.27.25 vendored under `src/vendor/plannotator/`): highlight a passage to comment, see open threads in a side panel, and pin-point comments on images.
- **Admin edit mode:** an admin can edit a draft revision in place (`PUT /api/documents/{id}/content`, admin login only), apply a suggestion with one click, and a **New document** dialog creates a draft from a blank page (opens in edit mode) or an uploaded HTML file.

## v1.35.2 - 2026-10-07

### Fixed
- Check-In Times counts samples received (lims_samples.date_received, same as Lab Throughput) instead of worksheet vials; test-order flag now matches.

## v1.35.1 - 2026-10-07

### Fixed
- Reports: samples registered straight into the LIMS under a test account (client = its e-mail, no order) are now excluded as test samples.

## v1.35.0 - 2026-10-07

### Customer Insights
- Customer Dashboard: Turnaround by test type (on-time, median turnaround, bench vs review/publish, per test family vs the lab, which test held up late samples), with a received period / month window.
- Customers list: sort by any column; filter by status and rep.

### Reports
- SLA Performance: received period (30D/90D/6M/1Y/All) and month picker.
- Test accounts: levi@valenceanalytical.com and drpeptide@harmonypeptide.com added; Analyte Trends now excludes test orders; Check-In Times uses the shared list.

## v1.34.1 - 2026-10-07

### Customer Insights
- At-risk customers show the account's sales rep.
- Average price by product shows the list price and the average % off list (paid units only; needs IS 1.0.35).

## v1.34.0 - 2026-10-06

### Customer Insights
- AccuMark Tools > Customer Insights: KPIs with prior-period deltas, new vs returning revenue, cohort retention, at-risk customers (overdue against their own usual re-order gap), first-order outcomes, add-on attach rate, revenue concentration, churn signals, and average price by product (post-coupon unit price; free units counted, not averaged).
- Customer detail Dashboard tab: spend and samples by month, order rhythm, test mix and analytes vs all customers, COA and SLA experience, what they pay per product vs the lab average, coupons used (terms and savings), free tests, and sales rep (Accumark Commissions history, SalesKing fallback).
- Customer list: insight columns including Rep.
- `/reports/customers/*` API for the UI and agents. Reads the Integration Service `wc_orders` mirror (IS 1.0.34). Internal and Feb 2026 launch accounts configured in `customer_insights/rules.py`.

## v1.33.1 - 2026-10-06

### Fixed
- The planning-board canvas and the Settings workflow graph follow dark mode: xyflow's zoom controls, minimap and dotted background no longer render as white panels.

## v1.33.0 - 2026-10-06

### Planning boards, slice 1: groups and boards backend
- **Deactivating a group suspends its board grants** (spec 4.8): members of a deactivated group lose the restricted boards and flags it granted until it is re-activated; admins are unaffected.
- **User groups.** New `user_groups` / `user_group_members` tables, admin CRUD at `/api/groups`, a Groups pane in Settings (create, rename, deactivate, edit members; delete only when unused). Groups are the unit of access for boards and, through board nodes, for flags.
- **Boards API.** `board_boards`, `board_grants`, `board_nodes`, `board_edges` and `/api/boards` (boards, grants, nodes with per-kind validation and optimistic versions, a positions batch that is all-or-nothing, edges, and a `for-entity` reverse lookup). Company boards are viewable by every active user and editable by granted groups; restricted boards cannot be created yet (`RESTRICTED_BOARDS_ENABLED` is off until the flag visibility slice lands). Boards a user cannot see answer 404 on every route.
- **`board_node` is a flag entity.** Frames, notes, links and text on a board can carry flags; a node of kind `entity` refuses them with a 400 that names the real anchor. Frames roll up their children's flags through `descendants`. Deleting a node or board with open flags is refused (409).
- **Flag registry gains visibility seams** (`can_raise`, `can_view`, `visible_entity_ids`, `search_scoped`) plus `can_view_entity` and `visibility_clause` helpers. `create_flag` consults `can_raise` when a type defines it; `/entity-search` passes the caller so scoped types can filter. No read path is filtered yet. See `docs/developer/flags-add-entity.md`.

### Planning boards, slice 2: flag visibility follows the board
- **Restricted boards are on.** A board granted to groups is visible to those groups and admins only; every board route answers 404 to anyone else.
- **Flags follow their anchor.** Every flag read path honors the anchor's visibility: point reads (detail, comments, assign, status, due, watchers, links, attachments, reactions, read marks) answer 404 with the same text as a missing flag; hidden attachments and comment reactions answer with the child's own not-found text, so a hidden child is indistinguishable from a missing one; All open, Unread, Activity, Summary, Search and the Slack morning digest (unread and assigned/overdue counts) filter through one SQL clause; a caller that passes no user gets the fail-closed clause. The descendants roll-up of a hidden frame answers `[]`, exactly like a missing id. State-change watches are gated too: arming a watch on a hidden flag (as its thread or as a comment action's target) is a 404 with the missing-flag text, `GET /watches?flag_id=` 404s a hidden flag, and the unscoped watch list omits watches whose thread or comment target is hidden. The Ready to Publish report, whose payload is shared by every login, shows a flag on a restricted board node as "Restricted" instead of its title (the flag still holds or admits the sample). Unanchored general tasks and legacy anchors are unchanged.
- **Nobody is pulled into a flag they cannot see.** Assigning, watching or mentioning a user who cannot view the anchor is a 400; linking a flag to a hidden entity or a hidden flag is a 404; hidden entity links render as "Restricted" and hidden flag links are dropped, and the link-added and link-removed events in the thread and the Activity feed blank the hidden target (the live stream never sends link event values). Removing a link whose other end is hidden answers 404 like a missing link.
- **Live updates respect the audience.** The producer stamps every SSE event with an audience derived from the anchor (everyone, the board's groups plus admins, or admins only for an orphaned anchor); the stream filters per connection and never sends the audience field. Group changes apply on the next reconnect. The Slack notifier subscribes as a system listener, DMs participants only, and re-checks every recipient against a restricted anchor at send time, so someone removed from the board's groups gets no further DMs. The Slack mark-read button passes the acting user, so it keeps working for board members.
- **Recurring templates are isolated.** A template mints as its creator (so an admin's template on a board node is allowed), and a template whose mint fails is logged and moved to its next run instead of stopping every other template. A refused watcher on a minted flag is logged instead of dropped silently.
- New seams for other entity types: `audience`, `seams.load_user`, `seams.set_membership_resolver`. See `docs/developer/flags-add-entity.md`.

### Planning boards, slice 3: the canvas
- **Boards page.** `#boards/overview` lists every board you can see; admins create boards, share them with groups (view or edit), and delete them.
- **The canvas.** `#boards/board?id=<slug>` opens an infinite canvas (React Flow): frames that hold other items, text, notes (markdown), links (open outside the app, never framed), people, and live entities (documents, samples, orders, worksheets) with their real labels. Drag to arrange, drop into a frame to group, connect handles to draw a relationship. Every save carries the item's version; if someone else saved first the board reloads and says so.
- **Side panel.** Selecting an item shows its open flags (frames include what is inside them), lets editors raise a flag on it, edit notes and links, preview a document, and see which other boards carry the same entity. Viewers get the same panel read-only.
- **Safety rails.** Deleting a board asks for confirmation (its items and connections go with it; a board with open flags cannot be deleted, and resolved flags stay in the flag history). Sharing loads the board's current groups before you change anything, so an unchanged save never revokes access.
- **Frames.** Resize a frame from its bottom-right corner; the resize is saved. Items inside a frame keep their place inside it.
- **Deep links.** A flag on a board item now opens the board with that item selected and centred (`?node=` in the hash, one-shot).
- Not yet: rollup badges on frames, moving an item back out of a frame, the attention dock, zoom-level rendering, Cmd+K jump, auto-layout, widgets (slices 4 and 5).

## v1.32.2 - 2026-10-05

### Fixed
- A SENAITE-born sample with a retested line (e.g. bac water) no longer sticks at Ready to verify after it is verified and published. The workflow engine now ignores the old retested copy of a line and uses the furthest-along live copy.

## v1.32.1 - 2026-10-05

### Changed
- Analyte Trends: the quantity band is now ±20% (was ±10%, which marked about half of all COAs as outside it). Colouring only; no pass/fail verdicts change.

## v1.32.0 - 2026-10-05

### Added
- Reports > Analyte Trends replaces the Reports Dashboard. Each product shows failed/tested for Purity, Identity, Endotoxin, Sterility, Heavy Metals and bac water assays, the median measured-vs-declared quantity, last-90-days vs prior-90-days trend arrows, and a Rising failures panel.
- The product page charts results on a real time axis in lab time, lists every result from the hovered day, highlights a COA's table row when its point is clicked, shows why each COA failed, and charts each bac water assay.

### Fixed
- The list and the product page now count the same published primary COAs. Additional COA copies and superseded COAs no longer inflate the counts, and a COA that failed endotoxin, sterility or identity no longer shows as conforming on the product page.
- Chart dates no longer show the previous day.

### Removed
- The card view and the Additional column on the reports list.

## v1.31.2 - 2026-10-02

### Fixed
- Native-born samples (no SENAITE UID) now get an SLA: the Customer Orders SLA column no longer reads "Awaiting sample" for a received native-born sample, and the Sample Details header shows its SLA. Both hooks key `/sla/status` on the sample UID, falling back to the sample id.
- An order whose samples are all published except cancelled/invalid/rejected ones now reads met instead of "Awaiting sample". Withdrawn samples are ignored by the order SLA verdict and never get an SLA clock.

## v1.31.1 - 2026-09-30

### Changed
- The "When you press Create" block now always says whether an email goes out: a waived order sends WooCommerce's order confirmation at once; a charged retest or new-sample add-on order sends the customer an invoice with the payment link; a charged same-sample add-on order sends nothing until the customer pays (copy the link from the Orders tab).

## v1.31.0 - 2026-09-29

### Changed
- **Add services now follows the same-sample rule.** While the original sample is in progress (not yet published), the Add services tab says "P-x is in progress: the selected services are added to this sample once the order is paid (or at once if waived).", Create reads "Add services to P-x", and it calls the new `POST /api/samples/{id}/addon-order` with `{profiles, variance_points, additional_vials, fee, reason}`: a WooCommerce add-on order against the original order, applied to the same sample on payment or waiver. No new sample, nothing carried or dropped, no "New sample:" line; the summary lists the add-on lines only and Billing Charged / Waived still applies. Once the original is published the tab keeps the old path (a new sample with the existing results carried) and Create reads "Create add-on order (new sample)". `retest-options` sends `original_published`; when it is missing the published path is used.
- The Orders tab shows same-sample add-on orders as "same sample" in the Sample column, then "applied" once the services reach the sample.
- **"When you press Create" in the Summary.** Replaces the one-line "New sample: ..." sentence with a block built from the same state as the request: the WooCommerce order it creates (customer, original order, amount or waived amount), what happens once paid or at once when waived (new sample with re-tested / carried / dropped profiles and variance, or services added to this same sample with the extra vials needed), whether the original sample changes, and whether the customer gets a payment email.

### Fixed
- The analysis hover's "Captured" time on Mk1-native rows showed the UTC clock as local time. Display-only fix: a `captured` value with no zone marker is read as UTC and rendered in the lab's time zone (America/Los_Angeles); the wire format is unchanged because COA readers consume it.

## v1.30.1 - 2026-09-29

### Changed
- **Retest overlay: one Billing choice per order.** The Re-test tab's "Retest fee" radio is replaced by a **Billing** radio (Charged / Waived (whole order free)) shown on both the Re-test and Add services tabs. Waived sends `fee: "free"` from either tab and WordPress zeroes every line (retest fee, variance, add-ons, extra vials), so the order completes at once and the new sample is minted immediately. The summary shows each line as "$0.00 (waived $list)" and the Total as "$0.00 (waived)"; missing prices no longer block Create when Waived. The free-order toast now reads "Order completed; the new sample is being created now."

### Fixed
- Received and sampled times on Mk1-native samples showed the UTC clock as local time; the registry now marks them UTC and the sample page renders every timestamp in the lab's time zone (America/Los_Angeles).

## v1.30.0 - 2026-09-29

### Retest overlay v2 (#263)
- **Two jobs, two tabs.** Actions > Retest now opens on **Re-test** (every profile row with Re-test and Carry results boxes; a row with neither is dropped from the new sample and the "New sample:" line says so) or **Add services** (every catalog service the sample lacks, priced from WordPress, unsellable ones marked "not sold post-order"; add-ons are always billed). Fixed titles per tab; Create reads "Create retest order" or "Create add-on order" and shows why it is disabled.
- **Itemised summary** replaces the Delta: retest fee (Charged / Waived, Re-test tab only), each add-on, variance at points minus one like the shop, extra vials under More options, and a Total.
- **Orders tab** lists every retest and add-on order for the sample with kind, date, total, status, the minted sample or a Copy link / Open for unpaid ones; an amber line above the tabs names unpaid orders. The order card shows only ordered lines with shop labels. Overlay widened to 760 px (the previous width class never applied).
- Backend: the retest spec gains `drop[]` (profiles omitted from re-test and carry are dropped, recorded, and named in a warning event, no longer a 400); `retest-options` lists add-ons from the whole active catalog with `sellable`, legacy alias profiles excluded, and profiles carry `verified_at` / `state_label`; `retest-info` and activity labels carry the drop list.
- Requires WordPress theme 2.59.0 (ordered-only context lines, `retest_orders`, Sterility USP-71 and Fentanyl as post-order add-ons).

## v1.29.1 - 2026-09-28

### Fixed
- **Retest overlay showed "price unavailable" for endotoxin and PCR add-ons.** WordPress keys add-on prices by its add-on type key, which became the native LIMS key in theme 2.57.1; the overlay still looked prices up by the old short type. The lookup now tries the native key first (heavy metals was unaffected because its key never changed).

## v1.29.0 - 2026-09-28

### Mk1-native retest
- **Retest from the sample page.** Actions > Retest on any sample opens the retest overlay: choose which of the original profiles to retest and which to carry, add services (endotoxin, sterility PCR, heavy metals, variance points) priced from WordPress, pick Paid or Free and Auto check-in, give a reason. Create makes the WooCommerce retest order through the Integration Service; a paid order waits for payment, a free one completes at once. (#253, #255)
- **Customer and pricing block.** The overlay shows the original order (number, customer, total, lines) with the live retest fee, add-on prices and variance point price, and lists pending retest orders for the sample with a copyable payment link. The Create toast keeps the link for 15 seconds. (#255, #259)
- **Carried results, not clones.** When the retest order is paid, the new sample carries the non-retested results as verified parent rows linked to the original vials (`Carried from P-xxxx-Sxx` chips); retested profiles get `Retesting` chips and added services `Added` chips. The original sample and its COA are untouched; parent retest of a carried row is refused with a pointer to a new retest. Activity events record carries and the spec. (#253)
- **Retest info both ways.** `Retested as` on the original and the RETEST banner on the new sample now come from Mk1 first (spec, order, source), with the Integration Service as fallback. (#253)

### Fixed
- **Parent retest of a vial-less placeholder stranded a hidden row (P-3016).** The workflow engine now ranks parent lines deterministically per keyword and refuses a parent retest whose source is a parent-hosted row, pointing at adding a vial instead. (#252)

### Testing
- Playwright end-to-end suite revived against devbox stacks (`e2e/README.md`), with a spec for the retest overlay. (#257)

## v1.28.1 - 2026-09-28

### Fixed
- **Inline field edits on native-born samples failed with "Not Found" (P-5178).** Every pencil-edit on the sample-details page (Client Lot, Declared Qty, Client Sample ID, Date Sampled, the COA Info fields) posted to the SENAITE field-update route keyed by SENAITE uid; a native-born parent has no uid, so the request returned 404 before any write. The route now resolves a native-born parent by its sample id and writes the Accu-Mk1 registry row directly, logging the change to the activity feed. Fields the row cannot store fail closed, and analyte peptides still go through Relabel or Replace. SENAITE-born samples are unchanged. (#260)

### PCR worksheet
- **Sort the samples list and the plate follows.** Order #, Sample ID, Sample identity, Received, Due and Priority are clickable column headers (click again to flip); `#` returns to worksheet order. The plate is dealt in the list's order, so Print, Preview and the QuantStudio and CSV exports follow too. The sort is saved on the worksheet (`bench_config.sort_key` / `sort_dir`), so every analyst sees the plate that will be printed. It replaces the "Order wells by order #" switch: Order # ascending stays the default, and a worksheet that had the switch off keeps worksheet order. Locked wells never move, so after a print a sort only re-deals the unlocked samples. Order boxes and tints show only when sorted by Order #.

## v1.28.0 - 2026-09-23

### Worksheets 2.0: rapid sterility PCR plate builder
- **A PCR worksheet is a run.** Open any worksheet whose samples are all PCR vials (native `pcr` or legacy `ster`, the same test) and the flyout shows Dennis's plate builder: the run header, the samples list across the full width, then a 96-well plate map (16S in columns 1 to 6, its 18S mirror in 7 to 12, one boxed block per order, the NPC after the last sample), the reagent calculations for every plate, and the PCR run log rail. One worksheet spans every order on the plate.
- **Wells lock when the plate leaves for the bench.** Print or the QuantStudio export pins every sample to its well; a locked well never moves. Samples added later take the wells after the last locked one and the NPC stays last. A locked well is never re-issued, even after its sample is removed. "Unlock wells" releases them on purpose (audited).
- **Exports and print:** the QuantStudio 6/7 Flex sample file (one per plate), the plate map CSV, the well list CSV, Preview and Print (one landscape page per plate, run strip on every page, notes on the last). Print is recorded as the run's start on the bench, as on the endo sheet.
- **Run status and parameters:** Plate made / Ran on QuantStudio tick every row at once and only ever set, like the endo sheet's tick-all headings; each sample row also has its own Made and Ran ticks, which set and clear, as on the endo table (Ran records the QuantStudio on the row); overage, curve, plate type and the order-sort switch are saved on the worksheet.
- Legacy `ster` vials now classify as PCR work everywhere (bench kind, run log).
- **A sample leaves a run through the inbox.** The PCR samples list offers Remove, not Reassign: the vial goes back to the inbox and joins the next run like a new arrival. Its locked well stays empty, because its liquid is still in the plate (`worksheets.well_high_water` records the highest well ever locked per plate; a lock at or below it is refused). A reassign from anywhere else releases the well.
- **Worksheet notes are a log.** Each note shows who wrote it and when, in lab time; a box below adds the next one, and notes are never edited or deleted. Text typed before the log existed shows first as an earlier note with no recorded author. The printed sheet carries every note with its author and time. New table `worksheet_notes`, `POST /worksheets/{id}/notes`, and `note_log` on every worksheet; the old `worksheets.notes` field is left as it is. PCR view only for now.
- **The plate map follows the dark theme:** deep blue and amber tints for the two assay blocks, a light order outline, dark empty wells. The printed sheet stays on paper colours.

## v1.27.4 - 2026-09-23

### Fixed
- **Pages could not scroll (every page, 1.27.3).** The DEV STACK bar change (#246) moved the app shell from a fixed viewport height to a percentage height under a new banner column, but the sidebar provider renders its own wrapper with only a minimum height in between, so the percentage collapsed, the content pane grew to its content and the page body, which never scrolls by design, clipped it. The sidebar wrapper now carries a definite height, so the pane is bounded and scrolls again, with room left for the banner on dev stacks. Measured on the stack: pane 648 px tall over 2,737 px of content, where before the fix it was 2,753 px tall with nothing to scroll.

## v1.27.3 - 2026-09-23

### Fixed
- **Analyte names on native-born samples (PB-1001).** The Analytes card printed "Analyte 1, 2, 3" with no peptide names on every native-born sample, blends and singles alike. The native Relabel work had hidden the whole "Peptide" row on native samples because it is the SENAITE inline editor; the row now renders read-only there with a hint pointing at Relabel, and legacy samples keep the editor. The data was never wrong.

### Added
- **DEV STACK bar** (#246): when the backend runs inside an accumark-stack dev stack (`ACCUMARK_STACK_NAME` set), the shell shows a bar naming the stack with links to its services. Inert on prod, where the variable is never set.

## v1.27.2 - 2026-09-23

### Fixed
- **Native-born samples in the worksheets inbox (P-5008, P-5009, P-5010, PB-1001, P-5014, PB-1004).** A parent born in Mk1 has no SENAITE uid. The inbox's registry candidate builder emitted an empty uid for it and the route looked parents up by uid only, so the family anchor was never found and the parent's native vials never reached any lane: every native sample the lab received was missing from HPLC, Endotoxin and Sterility. A uid-less parent is now identified by its sample id, the convention the registry list already used; container-parent suppression and the per-vial cards behave exactly as for legacy families.
- **Manage Sub-Samples greyed out on native-born samples.** The button and the wizard opener were gated on the SENAITE uid. They now accept a native parent (external LIMS system mk1) and hand the wizard an empty uid, which its backend calls resolve by sample id; the SENAITE-only remarks editor keeps disabling itself.

## v1.27.1 - 2026-09-23

### Fixed
- **Certificate photo and chromatogram on legacy samples (P-1777; 26 reissued certificates).** The mk1-mode attachment selector picked the newest row typed "Sample Image" as the vial photo with no content-type check. On samples whose chromatogram CSV was mirrored from SENAITE under that type (the May 2026 attach flow, 85 samples), COABuilder was sent the CSV as the photo and no chromatogram at all, so the PDF shipped with an empty photo frame and an empty chromatogram section while the digital view, which reads the first generation's S3 objects, looked fine. The photo arm now requires an image content type and the chromatogram arm accepts a text row typed "HPLC Graph" or "Sample Image"; the generate-flow attachments gate is kept in lockstep. No data change. The 26 affected additional COAs (orders 5604, 5605, 5267, 5268) are regenerated separately.

## v1.27.0 - 2026-09-21

The HPLC native-born release: slices 1 to 24 of the program (spec `docs/superpowers/specs/2026-09-10-hplc-native-born-design.md`). Every NEW HPLC order can be minted, benched, promoted and certified in Accu-Mk1 with no SENAITE record. Nothing routes there until the WordPress `profile_key` on the HPLC test-service row is set to `hplc-purity-identity` (the flip runbook, `docs/superpowers/runbooks/2026-09-12-hplc-native-flip-runbook.md`); the Mk1 profile `HPLC Purity + Identity` seeds inactive. The changes below under "Visible on every sample from this release" apply to every sample, native or not, on deploy day.

### Visible on every sample from this release
- **Analyses table: a Spec column replaces SLA and Captured.** One cell per row, two lines: the row's active spec on top (`≥ 98 %`, `= Conforms`, `As measured`, or a filed display override), the verdict under it (Conforms; Does not conform with the deviation the certificate prints, e.g. `-1.02%`; Pending; Report only; Not evaluated). Sortable, failures first; hover shows rule, result and verdict. The verdict is the backend's, judged by the same rule the certificate uses, so the table can never disagree with the COA. Every native family with specs filed shows them (endotoxin, PCR, heavy metals, fentanyl, USP 71, moisture, HPLC); SENAITE-origin services have no specs, so legacy HPLC rows show a dash. The sample-level SLA stays in the sample header. Applies to the sample details page, vial pages, Vials Quick Look and the native parent card.
- **Analyst column shows `F. Last`** when the profile has both names (the single name with one, the email with none). Parent rows, vial rows and the "Prepped by / Processed by" hover.
- **The data icon on each analysis row is now a link to its analysis service** (opens the flyout under LIMS > Analysis Services); hover shows the line's details, its analyst and capture time, and the specs filed on the service.
- **A promoted result keeps its capture time and analyst.** Promote copies the vial row's capture time (the latest among the result-bearing sources), analyst (worksheet stamp, else whoever entered the result, else the promoter) and processed-by onto the parent row, for every family. Who promoted stays on `created_by_user_id`, the promotions rows and the audit transition. A recalculated blend aggregate is captured at the recalculation. `scripts/backfill_parent_result_provenance.py` catches up existing parent rows through the same rule (dry-run by default; `--with-analyst` and `--include-legacy` need sign-off).
- **Native analysis rows ride the COA publish to `published`.** The workflow catalog always described the edge and nothing applied it: every native parent row (endotoxin, PCR, heavy metals and so on, already live) stayed `verified` after publish. Now they move to `published` with `published_at` and an audit row, as their own step after the ledger commit. A retest of a published row is allowed: the published value stays on the certificate until the retest is promoted, and the activity feed says so ("... retested AFTER PUBLISH: published value 99 % stays on the certificate until the retest is promoted. Re-publish required."). `scripts/backfill_published_analysis_rows.py` catches up samples published before this release (dry-run by default; only rows verified at or before the sample's last publish; `--include-legacy` needs sign-off).
- **Row joins use ids first, keyword only as the fallback:** promotions to parent rows, the vial overlay, the parent lock map, the worksheet and sample-prep SLA subjects, and the sample-status cascade. A keyword is not an identity on a native blend (every slot shares one keyword), and the keyword maps had produced a false HPLC product completion and a wedged lock map.
- **Native internal remarks** on native-born parents (`POST /api/sub-samples/parent/{id}/remarks`).
- **Manage Analyses (native block):** remove is enabled only on `ordered` placeholder rows.

### HPLC native-born, slices 7 to 24 (dormant until the flip, except where noted above)
- **Slice 7:** native parent attachments (chromatogram and sample image) served from the registry; unresolved-analyte flag; native-born lookup served from the registry instead of SENAITE.
- **Slice 8:** `legacy_hplc` COA archetype decides whether a native trio row rides page 1; the identity result is a select (`Conforms` / `Does Not Conform`) on native identity rows.
- **Slice 9:** native remarks; the analysis-service link and spec hover (above).
- **Slice 10:** native HPLC rows ship their Mk1-filed spec and verdict on the COA wire (`specification` + `conforms`), the same fields endotoxin and PCR ship; COABuilder 2.35.0 honours them on page 1. The certificate prints the lab's spec (e.g. `≥ 98 %`), not a built-in.
- **Slice 11:** bulk promote is slot-aware; a native blend no longer trips the "Duplicate keywords" guard.
- **Slices 12 to 15:** the id-first joins (above).
- **Slice 16:** losing the placeholder-seed race to the registration seed logs `order_upsert_seed_already_present` instead of a failure (benign, no data loss).
- **Slice 17:** picking `Conforms` on a native identity row saves the token, not the peptide name.
- **Slice 18:** blend aggregates (`HPLC-BLEND-TOTAL`, `HPLC-BLEND-PURITY`) are calculated on both tiers, nobody types them; a verified aggregate whose inputs change drops to `parent_to_verify`; a published one is never touched.
- **Slice 19:** native rows publish with the COA (above).
- **Slice 20:** retesting a published result is traceable: the event carries the row id, slot, title and the value and unit at the time of the retest.
- **Slice 21:** `scripts/backfill_published_analysis_rows.py` (above).
- **Slice 22:** the Spec column (above); COA generate and regenerate skip the SENAITE PDF attach for a native-born sample and its vials (two 404 round trips per native COA before).
- **Slice 23:** the `F. Last` analyst (above).
- **Slice 24:** the promote provenance carry-over (above).

### HPLC native-born, slices 1 to 6 (schema, intake, prep bridge, promote, COA shim, status relay)
- **HPLC-native foundation** (slice 1 of the native-born HPLC program, spec `docs/superpowers/specs/2026-09-10-hplc-native-born-design.md`): `lims_analyses.peptide_id` + `slot` (nullable, additive) with slot-aware root unique indexes; boot seed of the five native HPLC services, the `hplc-purity-identity` profile (seeded **inactive** — activating it is an explicit flip-runbook step, keeping it out of the Manage Analyses picker until then) and their wildcard specs; `hplc-purity-identity` accepted as the HPLC primary key alongside `hplcpurity_identity` in demand, seeding, verification and product-completion. Dark: no order carries the new key until the WordPress `profile_key` is set.
- HPLC-native slice 2 (spec `docs/superpowers/specs/2026-09-10-hplc-native-born-design.md`, M3+M4): a registry signal with no SENAITE id now mints a customer-facing `P-`/`PB-` sample from counters seeded at 5000/1000 (guarded boot migration) and never adopts a later SENAITE uid (identity collision → quarantine); `POST /s2s/lims-samples` honors `Idempotency-Key`; `GET /s2s/peptides` ships the Mk1 peptide list to the Integration Service; `Analyte{i}PeptideId` on the signal lands in `lims_samples.analytes`; HPLC vials of native-born parents seed the generic native trio per analyte slot (unresolved names ⇒ `peptide_id NULL` + `analyte_unresolved` reason, never a guess) with the two blend aggregates for blends; parent placeholders are minted per slot. SENAITE-born samples are untouched.

### HPLC native-born — slice 3 (M5)
- Prep bridge routes HPLC results onto native-born vials' generic trio rows by `LimsAnalysis.peptide_id` (never by keyword prefix); native identity rows receive the literal `Conforms` / `Does Not Conform`; unresolved (`peptide_id NULL`) rows are never written.
- Blend aggregates (`HPLC-BLEND-TOTAL`, `HPLC-BLEND-PURITY`) computed from per-slot native components.
- Variance replicate series, variance-set identity verdict, and spec peptide-tier anchor attribute native rows via `COALESCE(lims_analyses.peptide_id, analysis_services.peptide_id)`.
- Throughput report and FE HPLC/identity classifiers recognise the native keywords.
- Behaviour-neutral for SENAITE-born samples (all new branches keyed on native keywords / row-level peptide_id).

### HPLC native-born — slice 5 (M7)
- `coa/hplc_shim` maps native HPLC rows to the legacy wire vocabulary (`ANALYTE-{slot}-ID/PUR/QTY`, `HPLC-PUR`, `PEPT-Total`, `BLEND-PUR`) so the COA path never sees a bare native keyword.
- `legacy_rows` admits native rows and aborts on an unresolved slot rather than emitting a guessed identity.
- `sample_meta` analyte titles for native-born rows derive from the same shim helper as `legacy_rows`, so Title and `Analyte{N}Peptide` never diverge (the P-1611 class).
- COA variance analyte series, variance-set results, and the mk1 source resolver are now keyed per slot for native rows; the shadow reader excludes native HPLC rows from its candidate map.
- Parity tests exercise the vendored engine end to end for both single-peptide and blend native samples. COABuilder is untouched. Behaviour-neutral for SENAITE-born samples.

### HPLC native-born — slice 4 (M6)
- Promote is slot-aware: the native identity rule keys on `(analysis_service_id, COALESCE(slot,0))`, and the minted parent row inherits the vial row's `peptide_id`/`slot`/stamped title.
- Supersession and parent-retest lookup never guess across slots — `ParentRetestRequest.slot` threads through the route, cascade and `_find_active_parent_row`; a multi-slot native parent without a slot returns "no parent row" rather than picking one.
- Parent read surfaces (placeholder suppression, live-vial-state overlay) key on `(analysis_service_id, slot)` instead of service alone, so slot 2's outstanding placeholder no longer renders slot 1's state.
- Removal classification, pristine delete, and the reject cascade are slot-aware for native-born parents; the SENAITE-driven reject cascade stays keyword-only (legacy-only by construction).
- New `relabel_native_slot` + `POST /api/lims-analyses/parent/{sample_id}/native-slots/{slot}/relabel`, pristine slots only. Legacy Replace/Clear now 409 (`native_born_use_relabel`) on native-born parents; relabel is the only path.
- Renaming a slot nulls its stored `peptide_id` (never re-seeds the previous peptide from a stale id); the S2S customer-edit mirror restamps native placeholders the same way.
- Publish skips the SENAITE AR lookup entirely for native-born samples; the registry read surface now exposes `external_lims_system`.
- FE: parent retest requests carry `slot`; the Analytes card gets a Relabel dialog for native-born slots.
- Behaviour-neutral for SENAITE-born samples throughout.

### HPLC native-born — slice 6 (M8)
- Native status relay Mk1→IS on receive/verify/publish: `workflow/status_relay.py`, hooked into the single mk1-authority sample-status writer (`workflow/engine.py::_write_status_if_authoritative`); stable per-transition `event_id`s so a re-send de-duplicates on the IS side; never raises; records `native_status_relayed` / `native_status_relay_failed` events.
- `lims_samples.retest_of_sample_id` populated from registry-signal meta `RetestOfSampleId`.
- Native retest auto check-in (`native_auto_checkin`, triggered by meta `AutoCheckin`): copies the original native-born sample's receive photo and receive-time remark, then runs the native receive on the retest row.
- Native-born guards added to the remaining SENAITE-uid-keyed paths: attachment capture falls back to `sample_id` when the uid lookup misses; the SENAITE refresh (and its debug-refresh route) no-op for native-born rows; the IS event-stream puller and the parity script skip native-born samples.
- Behaviour-neutral for SENAITE-born samples throughout.

## v1.26.1 - 2026-09-21

### Changed
- **SLA cells say when the lab clock is paused, and in what unit.** "4.8h left" read at 7 PM on a sample due the next afternoon was correct (4.8 business hours, clock paused overnight) but did not say so. On a business-hours tier the units are now business hours and business days: `4.8bh left`, `2bd 3bh over`, target `32bh (4bd)`; a calendar-time tier keeps `h` / `d`. A moon after the value marks a business-hours tier whose clock is paused right now (before open, after close, a non-working day or a lab holiday, judged on the lab's own clock from the Business Hours settings), with the resume time on hover; it never shows on a calendar tier or a published row. The SLA hover gains a `Due:` line, in the viewer's local time like Received, from the deadline the status API already returned, and its headline reads "4.8bh left, due Sep 22, 01:49 PM"; while paused it adds "Lab closed. SLA clock resumes Tue 9:00 AM." All six SLA cells share the one clock (one timer for the page), fed from the app root.

## v1.26.0 - 2026-09-21

### Changed
- **SLA durations on business-hours tiers now read in business days.** A tier that only counts the lab's open hours sized its "days" at 24 hours, so a 48 business-hour target read "48h (2d)" when it is six working days, and 43 business hours elapsed read "1d 19h" (reported on the Sample Preps list, 2026-09-21). On every SLA cell and the shared hover, "d" is now one business day (the configured open-to-close window, 8 hours today) for a business-hours tier and stays 24 hours for a calendar-time tier; the hover says which. The SLA tier editor takes business days for a business-hours tier and shows the business-hour equivalent next to the input, so "3 business days = 24 business hours". The day length follows the Business Hours setting; changing the open or close time updates every label. Targets are still stored in minutes and the SLA engine is unchanged, so nothing downstream moves. Customer-facing "48-72 hours" is 2 to 3 business days.
- **Sample Preps: sortable columns, SLA first, creator by name.** Every column heading except Actions is clickable and toggles ascending and descending. The list opens sorted by SLA, most overdue first, then least time left, with rows that have no SLA clock (standards, not yet received) last, so the top of the list is what needs handling next. Sample IDs sort naturally (P-999 before P-1000) and Status sorts in workflow order. Created By shows "F. Lastname" from the lab-user directory instead of the email (email local part for an account no longer in the directory; the full email on hover).

## v1.25.0 - 2026-09-21

### Added
- **Customer detail: a Products toggle on the Orders card.** When on, each sample card shows its ordered-product chips (HPLC, Rapid Sterility, Endotoxin, Variance HPLC and so on), the same chips the Order Status page shows, read from the order payload already loaded (no extra requests). Off by default; the choice is remembered per browser (#239).
- **Endotoxin worksheets (Worksheets 2.0, endo first).** Any worksheet holding endotoxin vials is now the endo bench log that Dennis's `tools-dennis/endotoxin-log` prototype proved in September. An endo-only worksheet renders Dennis's run table in the flyout (bench order, editable overrides, run totals); a mixed worksheet shows a compact line under each endo item. Each row carries: received and due dates (the SLA engine's deadline, `due_at` on `/sla/status`, with any lab holiday it stepped over named), the weight and reconstitution volume (both analyst overrides, stored only when they differ from the order's declared quantity or the `MIN(10, 1 + FLOOR(mg / 50))` rule), the sample and LAL microlitres to pipette, vial concentration, and the bacteriostatic-water dilution path. The worksheet gains **Bench sheet** (landscape, exactly ten samples per page, priority pills, summary sheet last) and **CSV** for its endo rows, both built from the same figures. New nullable columns `worksheet_items.prep_weight_mg`, `prep_volume_ml`, `prep_dilution_factor`; the worksheet API adds the parent's declared weight, sample type, order number and identity to every item. `scripts/backfill_endo_worksheets.py` creates the missing September worksheets from the log's data file and stamps analyst attribution through the normal worksheet path (dry-run by default). Spec: `docs/superpowers/specs/2026-09-18-endo-worksheet-design.md`.
- **The endo worksheet now looks and works like Dennis's tool.** An all-endo worksheet opens the flyout at near full width with his layout: a **Run log** rail of endotoxin worksheets (open and completed, `GET /worksheets/bench-log?kind=endo`), the run title and actions, a meta strip (analyst, date made, due, orders), two-line column headers, the figures the analyst types (target, declared weight, volume to add) on the plain surface and the worked-out ones (sample, LAL, vial concentration) on a tinted one, run totals, and the Calculations legend. **Made** and **MCS** are tick boxes: the server stamps who and when (`worksheet_items.made_at` / `made_by_user_id`, `ran_at` / `ran_by_user_id`), writes an `audit_logs` row for every set and clear, and keeps `prep_status` in step (ready, in progress, complete). **Flag** raises a real flag on the vial, or opens the one already open. Target concentration is overridable (`prep_target_mg_ml`, default 1 mg/mL). His Accmk1 tick is dropped (the row is in Mk1). Also fixed: opening a completed worksheet while you had open ones bounced you to the first open one.
- **Endo worksheets: Preview, Print, and the data reports will need.** The tech prints the bench sheet, works the run on paper and keys it in afterwards, so the worksheet now follows that. **Preview** shows the print document as paper and **Print** sends it (Made, MCS and Flag boxes for the pen). Every print is recorded: the first is the run's start on the bench (`worksheets.printed_at` / `printed_by_user_id`), reprints only raise `print_count`, and each is an `audit_logs` row. The **Made** and **MCS** column headings tick every row still open in one request (`POST /worksheets/{id}/bench-ticks`); they only set ticks, never clear them. An **MCS** tick now records the instrument on the vial's analyses whenever the catalog leaves exactly one choice (analysis service, the active method covering it, the active instrument linked to that method), so instrument reports get data with no extra step at the bench; with two analyzers nothing is guessed and the apply bar still decides. It never writes a method: the COA's native section prints a row's method and promote carries it to the parent, and methods are not shown on COAs yet. The worksheet analyst filter shows people's names instead of emails, and narrow spots use the short form (`shortName`, "Forrest P.").
## v1.24.0 - 2026-09-18

### Added
- **Discussion threads on controlled documents.** A document can now be flagged like a sample or a worksheet: open a thread from the viewer header, @mention someone, assign it, give it a due date, attach files, and watch for the document changing status ("tell me when SOP-0001 goes active"). A thread is attached to the document's code, not to one revision, so a comment like "section 3 contradicts the spill procedure" stays open across the revision that answers it, and the thread shows which revision it was raised on. The library list gets a Threads column with the open count per document, and Documents is a filter in the flags inbox. A new "Document Review" flag type is meant for review comments and change requests and applies to documents only; every general type (Question, Blocker, Task) works on documents too. An open thread does not stop a draft from being activated. Raising a thread on a code that does not exist is refused.

### Changed
- **Accu-Mk1 no longer pushes "verified" to SENAITE, and a refused SENAITE push is no longer flagged.** SENAITE advances its own sample to verified as soon as its analyses verify, so the sample-level push only ever told it what it already knew: of the 325 verify pushes that reached the retry queue in production, 292 found SENAITE already there, 33 gave up, and none ever did anything. The publish and cancel pushes stay, with their retries (the publish retry has repaired real transient failures). Separately, the stranded-sample check no longer raises a flag when a SENAITE push gives up. Accu-Mk1 owns sample status, every Data Source reads Accu-Mk1, and nothing downstream reads SENAITE's sample-level state, so those 34 flags were noise; the one real divergence among them (P-1449) was correct in Accu-Mk1 with its COA delivered. The retry rows are kept as history and the workflow page's "SENAITE lagging" count still reports them.

### Fixed
- **Removing an Accu-Mk1-native analysis from the SENAITE remove control now says where to go instead of failing four times.** The SENAITE-backed trash in Manage Analyses proxies to the Integration Service, which removes an analysis object from the SENAITE sample. A service created in Accu-Mk1 (`origin='mk1'`, such as the heavy metals) has no SENAITE object, so the call could never succeed and came back as "it may be in a locked state" (P-2823 / MECURY-PPM, 2026-09-18, four attempts before the lab found the working control). Accu-Mk1 now refuses up front with a 409 that names the "Native (Accu-Mk1)" block in the same overlay. The guard is scoped to the proxy case only, so a native vial page still removes those rows, and it sits ahead of the worked-row guard so a refusal never writes first.

## v1.23.0 - 2026-09-18

### Added
- **Scheduled publish.** Sample Details > Actions > "Schedule publish…" parks a finished COA and publishes it later, on the normal turnaround cadence. Confirming regenerates the draft so the certificate's Published Date (and the reviewed / certified dates) read the scheduled lab-local date, then a once-a-minute job publishes it through the same route the Publish button uses. The dialog suggests a time late in the sample's SLA window (50 to 70 hours after receipt on the 3-day tier, the same share of a longer tier such as USP 71), skipping closed days and never later than an hour before the SLA deadline. Nothing publishes between 10pm and 5am lab time. A failed scheduled publish is never retried: it shows a red badge and raises a "Scheduled Publish Failed" flag for whoever scheduled it. Cancelling regenerates the draft with today's date, "Publish now" does the same before publishing, and any manual publish retires the schedule. While a publish is scheduled, the publish and regen routes answer 409 to any caller that has not cancelled first, so a post-dated certificate cannot ship early. New table `lims_scheduled_publishes`; minimum scheduling lead is 30 minutes (`SCHEDULED_PUBLISH_MIN_LEAD_MINUTES` overrides, for dev stacks).
- **Reports > Scheduled Publishes.** Lists every scheduled publish (firing, pending soonest first, failed), with a history toggle and a remove button. Ready to Publish parks scheduled samples in their own "Scheduled" section, out of the live counts, the way it parks On Hold samples; a failed scheduled publish stays in the live list.

### Changed
- **SLA clocks honour the tier set on an analysis profile.** SLA tiers hang off analysis profiles ("Sterility USP 71" = 14 working days), and the services on those profiles sit in no service group, so the Sample Details header, Order Status, Ready to Publish and SLA Performance judged USP 71 work against the 3-day default. Each service now owes one tier: the tightest tiered active profile, else the tightest group tier, else the default. The header and Order Status give an ungrouped service on a tiered profile its own bucket labelled with the profile name. Ready to Publish judges a sample against its tightest tier until a COA has gone out, then its loosest. SLA Performance judges a sample against its tightest tier (its clock stops at the first primary COA). "A COA has already gone out" reads the publish ledger as well as the `coa_published` event, which has no history before 2026-09-17.

### Fixed
- **A partially published sample no longer raises a "stranded" flag.** Publishing a COA while sterility, endotoxin or the heavy metals are still outstanding parks the sample at `waiting_for_addon_results`, or leaves it at `to_be_verified` when the last result is already in and only needs verifying. Both are designed resting places with their own catalog edges, but the stranded-sample detector read any publish as "this sample is finished" and flagged every one of them. It now flags only a sample whose status column disagrees with Accu-Mk1's own workflow engine, which is the real fault it was written to catch (a published sample whose badge never moved, the P-2605 shape). Measured against production before the change: all 20 open `published_in_ledger_not_status` flags were partial publishes, so the board drops from 55 open flags to 35 with no other sample affected.

## v1.22.3 - 2026-09-18

### Fixed
- **A document revision no longer has to restate its title.** `POST /api/documents` with a `code` and no `title` answered 422, so an agent asked to "revise SOP-0001 with this content" had to know and repeat the title. A revision now inherits the title and the description of the revision it supersedes when they are omitted; sending them still overrides. A new document still requires a title.

## v1.22.2 - 2026-09-18

### Changed
- **The documents library applies the house theme itself.** The `accumark-docs` stylesheet used to be inlined by the Claude Code publish script before upload, so a document created any other way (the labmanager MCP, an admin) arrived unstyled or with whatever CSS its author invented; the first bot-authored SOP (SOP-0001) came in with its own grayscale sheet. Mk1 now inlines the theme when a document is created, as the first `<style>` in `<head>` so a page's own CSS still wins, and adds the Google Fonts link when the page has none. A document that already carries the `accumark-docs` marker is left byte for byte as sent, so existing revisions and artifact pages are unaffected. The canonical file moved to `backend/documents/accumark-docs.css` so the backend image ships it; the publish skill no longer inlines. The size limit now applies to the stored (themed) bytes.

## v1.22.1 - 2026-09-17

### Added
- **Per-agent document tokens, and a co-author on every agent-written revision.** Agents (Jarvis, TARS, Claude Code) now publish to the documents library with their own token from `MK1_DOCUMENT_AGENT_TOKENS` (`jarvis:<token>,tars:<token>`, tokens of 32+ characters) instead of the internal service token. The internal token also opens the order and sample service endpoints, so it must not sit on a bot host; an agent token opens the documents API and nothing else. The token, not the request body, names the agent: a revision written through one records that agent as `co_author` (shown as "by Forrest Parker with jarvis" in the viewer and in the Author column), and a metadata edit records "<who> via <agent>". Agent tokens can create, revise, retitle, activate and archive; they cannot delete a draft or manage categories (403), which enforces on the server what the bot tooling already assumed. Admin logins and the internal service token behave exactly as before. Every agent write is logged as `documents.agent_write`. New column `documents.co_author`.

## v1.22.0 - 2026-09-17

### Added
- **Documents library.** Reports → Documents lists controlled documents published by agents (artifacts, SOPs), with search, category and status filters, a sandboxed in-app viewer, revision history, download, and admin retitle. Documents carry a code (ART-0012 / SOP-0003), a revision, draft/active/retired status and an effective date, following the Methods lifecycle; a new revision retires the previous active one and content is never rewritten. Settings → Documents manages categories. Agents publish with the `mk1-publish-document` skill over the existing service token (`POST /api/documents`). New tables `document_categories`, `documents`, `document_code_counters`; HTML bytes live in the vial-photo blob store, under `documents/` inside the photo prefix (`MK1_DOCUMENTS_S3_PREFIX` overrides). Spec: `docs/superpowers/specs/2026-09-15-documents-library-design.md`.

## v1.21.9 — 2026-09-16

### Fixed
- **Client Sample ID can be changed after a sample is verified or (partially) published.** SENAITE locks the field once the AR leaves the editable states and answered every save with 401 "Not allowed to set the field 'ClientSampleID'" (PB-0553). Accu-Mk1 is already the read source for this field, so the edit is now saved in Mk1 when SENAITE refuses it — the row is flagged (`client_sample_id_locked_in_senaite`) so the five-minute SENAITE refresh never overwrites it with SENAITE's frozen copy, and the toast says the change lives in Accu-Mk1 only. A plain 401 (bad credentials) or a lock on any other field still fails as before.

### Changed
- **Ready to Publish rows show the sample's priority glyph and a Flags column.** The glyph is the same one the samples list and inbox use and reads the resolved priority (customer → order → sample → vial); the page previously printed a text tag from the legacy ingest-time priority table, which stopped agreeing with the rest of the app once priorities were set in Mk1. The new Flags column shows every open flag on the sample, coloured by the dominant type, and clicking it opens the flags flyout.
- **The activity log now says who did it.** Every basic-info edit made through the field editor (Client Sample ID, Client Lot, COA branding fields, analyte slots) is logged as `sample_field_updated` with the old and new value, the user, and whether SENAITE accepted the write or Mk1 kept it. "COA vN generated" / "COA vN published" rows are stamped with the user who clicked Generate, Regen or Publish (including per-vial COAs), and "Status → …" rows carry the user from Mk1's own transition ledger when Mk1 initiated the transition. Prep-session start/complete lines still have no actor — that table never recorded one.

## v1.21.8 — 2026-09-14

### Fixed
- **A COA can be issued when one metal in a Heavy Metals panel could not be run.** Remove that metal from the sample in Manage Analyses, as for any test the lab withdraws; the certificate then prints the remaining metals and the skip is logged (`native_section_member_withdrawn`). Previously the native-sections rule that refuses a half-filled section treated the removed metal as still missing and blocked generation with "has no eligible result". A metal that is merely pending, under retest, or never seeded still blocks, and that message now says what to do: enter and verify it, or remove it from the sample in Manage Analyses.

## v1.21.7 — 2026-09-14

### Changed
- **A native-section result reported at the LOQ now prints "< LOQ".** The COA wire censored only results strictly below the spec's LOQ, so an Endotoxin USP85 result entered as 2.50 against an LOQ of 2.5 printed the number. At-or-below now prints "< LOQ" on the PDF and the digital COA; the verdict still evaluates the raw number (#209).

## v1.21.6 — 2026-09-14

### Fixed
- **Regen & Republish works again on non-conforming samples.** The regen route never forwarded the sample's customer remarks to COA Builder, whose lab-remarks gate refuses a failing certificate without them, so every regen of a non-conforming sample was rejected with "Non-conforming COA requires customer remarks" even when the remarks were already on the sample (P-2627). The route now sends `include_lab_remarks` and the remarks text exactly as the first generate does (#208).

## v1.21.5 — 2026-09-14

### Fixed
- **Per-vial COAs now embed their own vial's chromatogram, never a sibling's.** The vial certificate read whichever chromatogram was newest on the parent, so on a two-vial variance lot where only S02's trace had been pushed, vial 1's COA printed vial 2's chromatogram (P-2627). The chromatogram push now records which vial the HPLC analysis belongs to (`source_sub_sample_pk`, from the analysis' sample label), and a vial COA reads only the row linked to its vial — with no linked row the vial COA is refused with "No chromatogram is linked to vial P-2627-S01 — push it from the vial's HPLC analysis, or upload the CSV with that vial selected as the source." The other vials still generate; the parent COA is untouched. Historical push rows are stamped by `scripts/backfill_chromatogram_source_vial.py` (dry-run by default, `--apply` to write), matched by our own push filename against the same parent's vials only (#207).
- **The parent COA prefers the core vial's chromatogram.** When a chromatogram row is linked to the promoted core HPLC vial it is used; otherwise the newest row on the parent is used as before, so nothing that generates today stops generating. The rule that picked the row is logged (#207).

### Added
- **Variance lots get their per-vial COAs automatically after the primary COA.** The same per-vial generation the "Generate vial COAs" action performs now runs best-effort right after the primary COA on a sample with a variance vial set; vials that already have a live child are skipped, and a failure never affects the primary. The manual action remains for retries (#207).

## v1.21.4 — 2026-09-14

### Added
- **Ready to Publish shows a "Partially Published" chip** on rows whose primary COA is already out while add-on lines are still pending (workflow state `waiting_for_addon_results`). The hover says whether the add-on results are still pending or are in and a second publish is owed. The row's status badge now reads the workflow catalog label for the state instead of the raw slug (#206).

### Fixed
- Ready to Publish: the Why column had drifted away from Status · Lines since 1.21.2 because the lines sub-line printed every pending keyword and the long native keywords widened the auto-layout column. The sub-line is now bounded, with the full text on hover (#206).

## v1.21.3 — 2026-09-14

### Changed
- **A sample can no longer read Verified while a paid-for native test is still on its vial.** The workflow engine's line map skipped `ordered` placeholders (pre-promotion native demand) by construction, so the submit and verify cascades ignored them: 34 samples sat at Verified with PCR sterility or endotoxin still assigned, and a primary COA published from there landed at Published instead of Waiting for Add-on Results, leaving the add-on's own publish with no edge. Live placeholders now count as pending lines, the same rule the Ready to Publish map adopted in 1.21.2 (#203). No COA is gated: publishing the primary COA from Received takes the partial edge, and the add-on's promotion cascades the sample forward. Samples already at Verified do not move; their next publish is refused until the add-on lands.
- **"Waiting Addon" is now "Partially Published"** on the Order Status filter and tooltip, sample badges, the Receive page, the explorer and the sample dashboard, and in the workflow catalog. Same state, same slug (#204).

## v1.21.2 — 2026-09-14

### Fixed
- **Ready to Publish no longer badges a sample "All lines verified" while a native add-on is still on its vial.** The report grades the same line map the sample page's lock gate reads, and that map only saw promoted (`canonical`) and SENAITE-mirrored (`shadow`) rows. A paid-for native test that has not been promoted yet lives on an `ordered` placeholder, which the map ignored, so WP-7322 / P-2739 read 4/4 verified with its Rapid Sterility Screening (PCR) line still assigned on vial 3. Live placeholders now count as pending lines (#202). The vial lock gate is unchanged: it keys on `verified` only.

## v1.21.1 — 2026-09-13

### Fixed
- **Samples worked through the SENAITE proxy no longer strand at `verified` with a published COA.** Verifying a SENAITE-backed line from the sample page (`POST /wizard/senaite/analyses/{uid}/transition`) updated the mirror row and stopped, so the sample's engine state never re-derived (BW-0094 sat at `sample_received` through 19 days of proxy work). The route now drives the same engine cascade the native analysis routes do after a successful transition.
- The sample touchpoint re-runs its verb once after the cascades move the state. A publish from a lagging state used to take the partial-publish edge (`sample_received` → `waiting_for_addon_results`) or find no edge (`to_be_verified`), let the cascades catch up to `verified`, and never try the publish again — leaving a published primary on a `verified` sample (BW-0094, PB-0172, and the five "Limbo" samples repaired by hand on 2026-09-12).

## v1.21.0 — 2026-09-11

### Added
- **Customer portal sample edits reach the registry (Slice B.1).** `/s2s/lims-samples/fields` mirrors `SampleType` + `SampleTypeTitle`, so a customer converting a sample between Single Peptide and Peptide Blend from the WordPress order page lands on the right COA layout (`sample_type_title` feeds COABuilder's layout choice).
- Every accepted pre-receipt customer edit is written to the sample's Activity feed as `customer_sample_edit` — test type, analytes, declared total, sample name and branding, before and after. Until now the only record was a WooCommerce order note the bench never sees. An idempotent re-push writes nothing.

### Fixed
- Shadow analysis lines are re-synced from SENAITE after a pre-receipt edit, and lines SENAITE no longer has are pruned. A conversion replaces the AR's whole service set, but the field mirror carried only scalars and the analyte slots, so the registry kept lines the sample no longer had (arcitest UAT: SENAITE 17 lines against a registry showing 5, one of them dead). Pruning is shadow-provenance only, never runs on an empty SENAITE result, and re-checks the pre-received gate on its own session.

## v1.20.1 — 2026-09-11

### Fixed
- Order priority never reached the explorer order payloads (Receive page By-order rows, Order Status order rows) and assigning a priority at order level from Order Status failed with "order not found": the Integration Service hands out bare order numbers ("3008") while the registry stores "WP-3008". Every order lookup keyed by a caller-supplied number now accepts either form.

## v1.20.0 — 2026-09-11

### Added
- **Header quick nav.** The "Accu-Mk1" label in the top bar is replaced by three Enter-to-go boxes styled like the Worksheets pill — Sample ID (sample details), Customer Email (customer list, pre-filtered), Order ID (Order Status with only the Order ID filter set) — and a Ready to Publish button carrying two count chips: red = every line verified, green = Ready for Partial Publish. The same chips sit on the Ready to Publish entry in the sidebar.
- `GET /reports/ready-to-publish/summary` (totals only) for the chips. Both it and the full report read through a 60 s process cache that is cleared on every publish, so polling from every open window costs one report build per minute at most.

### Fixed
- Ready to Publish report ignores rejected / retracted / cancelled lines the way the workflow engine does. A sample with one rejected extra analyte (PB-0474 and six others on prod) never appeared before.

## v1.19.2 — 2026-09-11

### Fixed
- Stranded-sample check: a sample with no `date_received` (received on the SENAITE side, never re-read through a senaite-touching fetch) now falls back to its registration time for the scan window instead of being skipped entirely. P-2605 sat with `status=verified` / `native_status=published` for a day without a flag.
- `date_received` is stamped from the IS receive event when Mk1 has no value for it (SENAITE-side receives: auto check-in, SENAITE UI). Existing rows with a `receive` ledger row and no date are backfilled once on boot from the earliest receive event.

## v1.19.1 — 2026-09-11

### Fixed
- Receive page: the By sample list rows show the priority glyph (the order rows already did). (#188)

## v1.19.0 — 2026-09-11

### Added
- **Sample priority** (#186). Priorities are data: a managed list (name, rank, icon, color, pulse, active, default) under Settings → Priorities, each optionally mapped to an SLA tier (the per-service-group exceptions on the SLA pane follow the list). Explicit priority at customer, order, sample and vial level, resolved most-specific-first (`NULL` = inherit) by one resolver on the backend and a fixture-validated mirror on the frontend; every list row, the details payload, explorer orders and inbox items carry the effective priority inline, so no surface makes a second request. Set it from the sample and sub-sample pages, the order status page, the receive wizard (sample panel, vial tab) and the order-receive session; bulk/single from the inbox card. A compact glyph (bare on rows, tinted on cards/headers, nothing for Default) marks samples on the samples table, sample cards, order rows, vial board, inbox (families ordered by rank), worksheets and active boxes. Every change writes `priority_audit` and shows in the sample activity log with the actor; SLA snapshots are recorded at receive and at the first real publish so reports grade against what was promised. The WordPress order payload's priority lands on the order at create. Legacy `sample_priorities` rows (sample- and vial-keyed) are backfilled once on first boot; the table and the `/sample-priorities/lookup` route are retired in a follow-up release. Spec `docs/superpowers/specs/2026-09-09-sample-priority-design.md`.
- **Ready to Publish report** (#187) under Reports: samples with every line verified or flagged Ready for Publish / Ready for Partial Publish, most critical first, grouped by order, with On Hold flags parking a row below. Column headers sort (sample, analytes, status, why, received, SLA; third click restores most-critical-first) and the SLA cell hovers the shared SLA breakdown card used on Order Status (the report's SLA block now carries the tier's business-hours flag).

### Changed
- SLA tier resolution in the frontend is keyed by the effective priority key from the row shape instead of the SENAITE-uid priority lookup; `InboxPriority` is a plain string alias for one release. `PUT/DELETE /sla-priority-tiers/{priority}` validate against the priorities table.

### Deploy notes
- Full Mk1 deploy (one VERSION tags both images); the priority migration runs on backend boot. Prod `sla_priority_tiers` is empty and `sample_priorities` holds 6 legacy rows to backfill. Map no priority to an SLA tier until this release is live everywhere.

## v1.18.3 — 2026-09-10

### Fixed
- **Accu-Mk1 now owns the identity CONFORMS verdict on the COA wire.** P-1986 (HGH) rendered its identity DOES NOT CONFORM on the certificate although the stored result was a pass. In mk1 mode COABuilder derives the expected name from the registry analyte slot title — `lims_samples.analytes`, the check-in copy of the SENAITE service title, `"Somatropin - Identity (HPLC)"` — and does a `startswith` against the raw result the prep bridge wrote, which is the catalog peptide name `"HGH (Somatropin)"`. Two Mk1 catalog fields that disagree (service 264 vs peptide 235) made a conforming identity unsatisfiable, and nothing read SENAITE to get there. The new `coa/identity_verdict.py` evaluates the stored value with the existing identity rule against the linked peptide name, the service's legacy `peptide_name`, and the service-title prefix (fail tokens win), and `legacy_rows` emits the literal **`Conforms`** token when it passes — the same vocabulary the HPLC native-born design writes for native identity rows and one COABuilder's matcher already accepts. On a pass COABuilder prints the slot display name, never the raw string, so certificate text is unchanged; non-conforming, free-text and blank values ride raw and keep failing exactly as before. Measured against every production identity row (8,552): the only rows whose verdict changes are P-1986's three. Variance replicates and per-vial figures are deliberately untouched — their identity cell is customer-visible on the variance matrix. (#185)

## v1.18.2 — 2026-09-10

### Fixed
- **The Reports sync-debug source set is now published PRIMARY COAs only.** `published_coa_results` is a read model at lab-result grain — one row per analyte per published primary COA — but `/reports/sync-status` and `/reports/resync` never encoded that grain, treating every published generation as owed a row. In production that meant a permanent "Tables are out of sync" banner listing **2869 missing codes, every one of them an Additional COA and not a single primary** (primaries were 2811/2811, i.e. 100% covered; additionals 188/3057). An ACOA is the same lab result reissued under another brand, carries no extra lab workload, and all 1115 ACOA samples already have a published primary — so the far more serious half was the **"Re-sync Now" button**, which used the same naive query and would have inserted all 2869 rows. Because a child mints its own `verification_code`, `/reports/dashboard`'s `DISTINCT ON (verification_code)` cannot collapse a copy and `/reports/purity-trend` does not dedupe at all: pressing it would have inflated `total_coas` 3018 → ~5868, double-counted conforming/non-conforming for 1115 samples, and put a duplicate point on every trend chart. The source set now filters `parent_generation_id IS NULL`, and orphans are redefined as report rows that are not a published primary — which also catches the 188 additional-COA rows left behind by the table's 2026-04 creation backfill. Report-side counts stay deliberately unfiltered (physical table contents) so the banner's mismatch still surfaces "the table holds rows it should not"; that decision is pinned by a test. Verified read-only against production Postgres: missing 2869 → 0, orphans 19 → 207 (342 rows). Handler ruling 2026-09-10. Corollary: the Integration Service write path is now **correct as-is** — `_populate_reporting_table` is never called for children, and the unwired ACOA publish path is the desired behaviour, not a bug to fix later.

### Changed
- The sync-debug page states the grain in its own copy, and **Re-sync now asks for confirmation**, showing how many primaries it will backfill and how many orphaned codes it will delete — the purge is 342 rows, not the 19 it was before this change.

## v1.18.1 — 2026-09-10

### Fixed
- **The sample-scope `verify` catalog edge now gates on verified-OR-published, like `publish` and `submit` already did.** It was the only edge the 2026-08-23 widening missed, and that gap is the whole `no_edge:publish` residual class found while flipping status authority: a legacy family's line that SENAITE had already published surfaces in `native_parent_line_states` as `published` (Mk1 holds only a `senaite_mirror` shadow row for it), so a strict `verified` list refused `verify` on 12 fully-finished samples — BW-0095/0096/0097/0098/0100/0105, PB-0278, PB-0294, P-1615, P-1616, P-2635, P-2636 — which then refused `publish` from `to_be_verified` with `no_edge` and stranded there indefinitely. Widening is strictly permissive: it can only allow transitions that were previously refused. Fresh databases get the value from the seed; existing ones are covered by a guarded boot `UPDATE` whose `LIKE` test cannot match an already-widened value, so it is idempotent — the same fresh-vs-existing split the publish widening used. Applied to production by hand at the flip; this brings the code back in line. All 12 then walked `verify → verified → publish → published` with no badge movement, because their status column already read `published` and only the engine was behind.

## v1.18.0 — 2026-09-10

### Changed
- **Promote writes Accu-Mk1 first** (Handler ruling 2026-09-10). `POST /api/lims-analyses/promote` used to write and verify the SENAITE analysis line and only then commit the Mk1 rows, failing closed with a 502 if SENAITE refused. That order dated from when SENAITE was the source of truth; post read-independence the canonical rows are what Sample Details and the COA wire actually read, so it put the mirror ahead of the source of truth — and when the half that failed was the Mk1 commit, the family was left with a verified SENAITE line, no Mk1 promotion, and (because the lock map reads that mirror) no Promote verb in the UI either. Both P-2553 and P-2606 landed in that state and needed `promote_to_parent` replayed by hand against production. Promote now commits the Mk1 promotion **before** SENAITE is contacted, then tees the write-back. A write-back failure leaves the promotion standing, logs `senaite_promote_writeback_failed`, and records the same event on the parent so the lagging mirror is visible in the activity feed rather than only in a log line that rotates. Unchanged: `origin='mk1'` services still skip the write-back entirely, a locked SENAITE line still diverges deliberately and records `senaite_line_diverged`, and a Mk1 commit failure still fails the request — but now with nothing written to SENAITE and so nothing to reconcile. Contract change: promote no longer returns 502 when SENAITE is unreachable; the two tests that pinned the old behaviour were rewritten deliberately, not repaired.

## v1.17.0 — 2026-09-09

### Added
- **Sample-status authority switch** (`Settings → Data Source → Sample status authority`): under `Accu-Mk1` the workflow engine writes the sample's status from the catalog and SENAITE follows; the SENAITE-sourced mirrors (registry heal, IS event stream, sub-sample parent refresh) stop writing it. Default stays `SENAITE`. Spec `docs/superpowers/specs/2026-09-09-sample-status-authority-flip-design.md`.
- **SENAITE tee with read-back and retry**: verify / publish / cancel are teed to SENAITE, proven by re-reading the AR (SENAITE answers 200 to refused transitions), and refusals are queued in `lims_senaite_tee_retries` for the `senaite_tee_retry` job (5 min; backoff 5 → 720 min; gives up after 8 attempts). A refused publish issues `verify` first (the PB-0462 "stuck To Verify" class). **Cancel is Mk1-owned**: once Accu-Mk1 cancels a sample its state is authoritative and SENAITE is not kept in sync — the tee fires one best-effort attempt, and any other outcome (SENAITE allows cancel only before any analysis is assigned; transport failures count too) is recorded `senaite_only` and never queued, so a deliberate cancellation cannot age into a stranded flag. The shadow summary reports `senaite_lagging`.
- **Stranded-sample detector** (`workflow_stranded_check`, 15 min, read-only): raises one `Workflow Stranded` flag per sample whose verified lines are ahead of its status, whose publish ledger has no matching status, whose native and mirror disagree under Mk1 authority, or whose SENAITE tee gave up; resolves the flag when the condition clears. Cascade refusals are now recorded with their first unmet requirement. No scheduled converge: divergences are surfaced, not swept.
- **Cancel sample** from any state: `POST /api/samples/{id}/cancel` (dry-run preview, reason, confirm; 409 already cancelled / no edge, 412 preview-or-requirements) plus the sample page's "Cancel sample…" action with a typed confirm. Pending analysis rows are cancelled (new analysis-tier `cancel` verb, `cancelled` state) and released from their worksheets; finished rows stay as history; a published COA stays live and the dialog says so. Catalog `cancel` edges seeded from every sample state.
- **Catalog is the source of truth for status vocabulary**: the status writers accept any active catalog state (Settings → Workflow), badges take their label from the catalog with the hardcoded map as fallback, and a seeded partial-publish pathway (`sample_received → waiting_for_addon_results` on `publish`, back to `to_be_verified` on `submit`) keeps the add-on-pending badge meaningful.

### Fixed
- Sample details: a vial row is no longer locked out of **Promote** when the parent's SENAITE line is verified but Mk1 never recorded the promotion. `native_parent_line_states` falls back to the shadow row's mirror state for any keyword the canonical tier has never held, which is what keeps genuinely legacy families locked — but it also locked families whose promote had landed in SENAITE and been lost on the Mk1 side, leaving the lab a "Ready to Promote" row with a padlock, no verbs, and a `lockVarianceSet` 409 behind it (P-2553, P-2606). The fallback now stands down for any keyword whose family still holds a vial row that `promote_to_parent` would accept as a source, which is its own `to_be_verified` precondition. Promote already accepted these — it diverges over a locked SENAITE line and records `senaite_line_diverged` (1.12.1) — so this only stops the UI hiding a verb the backend would have honoured. Families with no vial rows, with finished vial rows, with unresulted rows, or whose only rows are superseded (`retested=True`) keep the lock exactly as before; measured against production, the change unlocks nothing that is currently locked (129 shadow-fallback locks, all retained) and only ever applies to a family that gets into this state from here on.

## v1.16.3 — 2026-09-09

### Fixed
- **SLA Performance: `thin` and `min_timed_for_family` reached the browser.** Both were dropped by FastAPI's `response_model` in 1.16.2 — `SlaPerfGatingFamilyOut` and `SlaPerfGatingOut` never declared them, and Pydantic ignores extras on input, so nothing raised at any layer. The department table therefore rendered heavy metals (5 timed samples) with no "too few" marker and its over-target percentage reddened, and the headline sentence could name it as the gating department: exactly the misreading the flag exists to prevent. Regression guard `test_response_model_declares_every_key_the_engine_emits` walks the *engine's* output against the real response models and fails on any undeclared key at any depth — walking the route's response instead passes vacuously, because a stripped key is already absent from it. (#181)

## v1.16.2 — 2026-09-09

### Added
- **SLA Performance report** (`GET /reports/sla-performance`, [SlaPerformanceReport.tsx](src/components/reports/SlaPerformanceReport.tsx)) under Reports → SLA Performance. Companion to Lab Throughput: that one counts the work arriving, this one measures what came back out and whether it met target. Receipt-month cohorts that count still-open work against the rate (the delivery-month view drops it and flatters the lab), a delivery curve against the target line, **which department finished last on late samples** — the gating cut, per (sample, family) `max(verified_at)` — the bench-versus-publishing stage split, and an at-risk board of open work by business hours remaining. Filters for customer, order, department and family, with facets computed before scoping, backed by a 60-second per-process row cache like the sibling report. Elapsed time and tier precedence come from `sla_engine` (`compute_business_minutes`, `resolve_sla_tier`) and family classification from `throughput.classify_keyword`, so the report cannot drift from the app or from its sibling. Target resolves per sample, so the numbers follow the day a service group is given its own tier. Pure engine in `backend/sla_perf.py`.

## v1.16.1 — 2026-09-09

### Added
- **Lab Throughput report** (`GET /reports/throughput`, [ThroughputReport.tsx](src/components/reports/ThroughputReport.tsx)) under Reports → Lab Throughput. Tests received per day by family (HPLC panel / sterility incl. the catalog-arc `STERILITY-PCR`+`STERILITY-USP71` / endotoxin incl. `ENDOTOXIN-USP85LAL` / Bac Water panel / heavy-metals panel), samples and vials received, primary + additional COA output and samples completed, HPLC bench vials by instrument, open backlog with age/status buckets, day-of-week profile and add-on attach rate; the KPI row compares the last 30 days with the prior 30 per business day. Unlike the sibling reports, days are bucketed server-side in the lab timezone by a pure engine (`backend/throughput.py`) that de-duplicates analyses on (sample, keyword) across shadow + canonical provenance; test orders are hidden by default and `include_test_orders=true` refetches with them. Server-side filters `client=`, `order=`, `department=` and `family=` scope the counted samples (the page copies the Vial Status department chips + sub-chips, a Customer select and an Order # box; facets ride in the response), backed by a 60-second per-process row cache so a filter change is a cheap round trip with the same ~60 KB response; a failed refresh serves the cached rows with `cache.stale`. In-app port of the offline `lab-throughput-report` skill. Spec: `docs/superpowers/specs/2026-09-09-lab-throughput-report-design.md`.

### Fixed
- Sample details: the primary-COA **Regen & Republish** action is reachable again in mk1 read mode. The native details builder never populates `published_coa` (`registry_details.py`), so since the 2026-08-27 `sample_details` read-source flip the Generated COAs card always rendered the read-only fallback list and `PublishedCOACard`, the only owner of the button, never mounted (the Additional COAs Regen survived because it keys off `generation_id`). The confirm + `regen-primary-coa` + toast flow is extracted to a shared `PrimaryRegenButton`; the fallback list renders it on the newest published root row only when the Generated COAs card passes `onPrimaryRegenerated` (the Core COA card does not). `regen-primary-coa` needs nothing from the SENAITE ARReport and still sends `skip_additional_coas`, so additional COAs keep their codes. Render test `src/test/generated-coa-fallback-regen.test.tsx`. (#175)

## v1.16.0 — 2026-09-09

### Added
- **`POST /s2s/lims-samples/fields`** — targeted field mirror for pre-receipt
  customer edits (portal Slice B, PR #161). The Integration Service pushes the
  SENAITE-shaped field set a customer changed on the order page (branding
  `Coa*` fields, `Analyte{i}Peptide` / `Analyte{i}DeclaredQuantity` slots) and
  Mk1 applies it to the resolved `lims_samples` row through the same mirror
  logic its own field-edit endpoints use (`_apply_senaite_fields_to_row`,
  extracted so both paths share one implementation). Response is
  `{updated, locked, missing}` per sample: a received sample is `locked` and
  left untouched; an unknown sample id is `missing`. Analyte edits rebuild the
  slot list positionally (the v1.15.3 rule) and clear the sample's stored
  analyte aliases only when an `Analyte{n}Peptide` key is present in the push,
  so a branding-only edit never touches aliases. Internal-service-token gated.

## v1.15.3 — 2026-09-08

### Fixed
- Registry analyte slots are positional again: `lims_samples.analytes` keeps an empty middle slot as a `{"name": null}` placeholder (trailing empties trimmed) instead of compacting the list, so every `Analyte{N}`-by-position reader — registry details `slot_number`, the parent-table labels, the COA name resolver, `coa.sample_meta`, the inbox overlay — keeps SENAITE's slot numbers after a slot is cleared. On PB-0469, clearing slot 2 had re-labelled BPC-157 as "Analyte 2" against the slot-2 results, TB500 as "Analyte 3", and left slot 4 unlabeled, on the sample page and in COABuilder's declared list alike. The dual-write mirror (`apply_senaite_fields_to_row`) follows the same rule. (#173)
- Parent table / COA wire: a SENAITE shadow row is now hidden once its keyword has ANY canonical history (retracted or rejected included), not only when a live canonical row exists. Un-promote / retest retracts the native row but SENAITE keeps its verified line (locked, never retractable there), so the mirror kept resurfacing the withdrawn value — PB-0469's orphaned slot-2 duplicate rode into COABuilder as a fourth measured pair. Same rule `native_parent_line_states` already applied. (#173)

## v1.15.2 — 2026-09-08

### Fixed
- Vial Status Board "Assigned" column was always empty: adding a vial to a worksheet only stamped the analyst and never applied the `assign` transition, so no `lims_analyses` row ever carried `review_state='assigned'`. Worksheet add now applies `assign` to the vial's pending rows, remove applies `reset` (result draft preserved via `preserve_draft`), worksheet complete releases every claim (`worksheet_released` event), and reassign keeps the claim instead of bouncing assign→reset→assign. `apply_transition` gains `commit`/`preserve_draft`; new `RESULT_PENDING_STATES = {unassigned, assigned}` so the prep bridge lands results on assigned rows too. One-off `scripts/backfill_worksheet_assign.py` (dry-run default, `--apply`) stamps the rows already sitting on open worksheets. (#171)
- PB-0469 duplicate-analyte incident: the sample page's inline per-slot Peptide editor could write the same peptide into two SENAITE analyte slots (free text, no gates, no cascade); a Process-HPLC re-run then fell through the prep bridge's slot routing into the generic `ANALYTE-{slot}` rows and bulk promote duplicated the result on the parent. The inline editor now refuses `Analyte{N}Peptide` writes once the sample has vials (409 — use Replace or Clear) and values that duplicate another slot (409; live slot map read from SENAITE, 502 fail-closed); Replace refuses a peptide that already occupies another slot (409); the prep bridge never falls back to generic rows once a peptide's per-substance `PUR_/QTY_` rows exist in any live state, and `_resolve_slot` returns None on an ambiguous slot map instead of "first wins"; `ANALYTE-{n}-*` rows classify as Core HPLC (the unlabeled section on the parent table). One-off `scripts/repair_pb0469_duplicate_slot.py` (dry-run default, `--apply [--rename-to GLOW]`). (#172)
- `scripts/deploy.sh` honours a `REMOTE_HOST` env override so deploys can run over Tailscale after the 2026-09-08 firewall change. (#170)

### Added
- **Clear analyte slot** — `POST /explorer/samples/{id}/analytes/{slot}/clear` mirrors Replace's gate order: `dry_run` preview → 409 on published → 412 with impact unless `confirm` → blank `Analyte{slot}Peptide` + `DeclaredQuantity` → drop alias → remove the parent identity service → retire the peptide's vial rows (pristine deleted, worked rejected, promoted force-retracted) → registry refresh → `analyte_slot_cleared` event. Fields-only when the same peptide still occupies another slot. Sample Details gets a **Clear** button beside Replace with a dry-run cascade preview and typed-confirm dialog; the inline Peptide / Declared Qty editors render read-only once vials exist. (#172)

## v1.15.1 — 2026-09-08

### Fixed
- Multi-sample orders lost their native parent-tier placeholders for every sample but the last (P-2687/P-2688/P-2689 vs P-2690): the registration-signal background task asked IS for the sample's services before IS had committed the order and returned silently on the 404. The order upsert (`POST /s2s/orders/upsert`), which IS sends after its commit, now carries `services`/`package` on each sample stamp and seeds the placeholders + `catalog_snapshot` itself (second phase after the stamp commit, per-sample commit, never fails the upsert). The registration path stays as an idempotent fallback and warns instead of returning silently.
- Order upsert no longer clears a stamped `wc_line_item_ids` when a stamp arrives with an empty list.
- Heavy Metals blocked COA generation on P-2690 ("No verified result yet" for Arsenic/Cadmium/Lead/Mercury) despite the 2026-08-12 ruling that HM never blocks: the `hm` vial role and its four `-PPM` services had been created under **Analytical**, so the department-driven exemption (`coa_exempt_keywords`) never covered them and their `ordered` placeholders read as missing sources. Data correction via the new audited `scripts/fix_heavy_metals_department.py` (dry-run default, CatalogChangeLog row per service); `backfill_departments` now logs `catalog.backfill.profile_member_department_mismatch` at ERROR on every boot for any profile member outside its role's department, so this class of defect can no longer hide. Side effect once corrected: HM classifies as an addon family (not HPLC) in the COA family classifier, which is the documented intent.

### Added
- `lims_analyses/order_seed.py` — one seed path (`seed_parent_from_services`) shared by the order upsert, the registration fallback, and the new heal script; `find_parents_missing_native_placeholders` finder.
- `catalog.departments.profile_department_mismatches` (pure read) + boot-time ERROR guard; `scripts/fix_heavy_metals_department.py`.
- `scripts/heal_missing_placeholders.py` — dry-run/`--apply` convergence heal for parents whose live native vial rows have no parent-tier row (cron-able via `docker exec`).
- Spec + plan: `docs/superpowers/specs/2026-09-08-order-upsert-placeholder-seed-design.md`, `docs/superpowers/plans/2026-09-08-order-upsert-placeholder-seed.md`.

## v1.15.0 — 2026-09-01

### Added

- **Vial Status Board (read-only v1)** — department kanban + matrix view over
  sub-samples: role columns, per-cell status ladder, worst-of overall. Matrix
  cells read lane-scoped vials; overall is never "Complete" without ordered
  work. (#164)
- **Lab-added native profiles report on the COA** — gate-rule change: the WP
  order is no longer the sole authority for reportable native profiles. A
  profile added to the sample via Manage Analyses (comps, format retrofits)
  reports exactly like an ordered one: half-entered aborts, removal withdraws,
  not-yet-run defers. Samples with no lab-added profiles produce a
  byte-identical wire document. (#166)

### Fixed

- **Receive-page order flags no longer 400.** `order` is both a registered
  flag entity and a builtin item kind; the virtual-kind lookup now yields to
  registered entity seams, so entity-anchored order flags create instead of
  being rejected with "item kind 'order' takes no entity_id". (#163)
- **Bac Water trio never mirrors onto HPLC vials.** The trio services joined
  the Analytical department (worksheet-inbox lane visibility, 2026-09-01);
  an explicit parent-bench guard keeps check-in seeding from minting dead-end
  vial-tier rows — BW results stay on parent shadow rows. (#165)
## v1.14.1 — 2026-08-31

### Fixed

- **COA console step labels follow the COA source.** With `coa_generation=mk1`
  (read-independence, live in prod) the Generate console said "Connecting to
  SENAITE" while the backend read the native registry. The first step now
  says "Reading sample registry" in mk1 mode; the attach step keeps its
  SENAITE label because the PDF attach (and publish transition) still write
  to SENAITE in both modes. Sub-sample COAs keep SENAITE labels, matching
  the backend is_sub gate. Step ids are unchanged (errorStepFor contract).

## v1.14.0 — 2026-08-31
- **Order flags on Receive** — a "Raise a flag" button now sits next to
  Process on every By-Order row (`entity_type="order"`, keyed by order
  number) and next to each sample in the expanded order detail
  (`entity_type="sample"`), so lab staff can flag an order or a specific
  sample without leaving the receive workflow.
- **Ship-from line in the expanded order detail** — each expanded By-Order
  row shows "Ships from: {city}, {state} {country}" sourced from the new
  registry-backed order read, batched (one request for every visible order
  number, never per-row) via `getRegistryOrders` / `GET /registry/orders`.
- **`lims_orders` registry + server-to-server upsert** — a local orders
  registry table backs the new `GET /registry/orders` batch read and a
  server-to-server upsert endpoint that keeps it current, mirroring the
  existing `lims_samples` registry pattern.
- **`wc_line_item_ids` registry passthrough** — `SenaiteSample` (and the
  `/registry/samples` read it comes from) now carries the WooCommerce
  line-item ids a sample was created from.
## v1.13.0 — 2026-08-31
- **Logistics capture (customer-portal Slice A, PR #150)** — four new
  `lims_samples` registry columns: `vendor_name` (customer-declared
  vendor/manufacturer, arrives on the IS creation signal, internal-only),
  plus `shipping_carrier` / `tracking_number` / `tracking_url`
  (customer-saved after checkout via the new
  `POST /s2s/lims-samples/shipping` bulk endpoint, which applies only to
  not-yet-received samples and reports `{updated, locked, missing}` —
  received samples keep the tracking they arrived under). All four render
  on sample-details in both read sources; the Receive page (both views)
  gets a clickable tracking link that opens the carrier page without
  triggering the receive wizard. Reconcile/backfill provably cannot
  clobber the new columns; vendor survives creation-signal replays.


## v1.12.5 — 2026-08-31

### Fixed

- **Manually-attached chromatogram CSVs now satisfy the COA gate (mk1
  mode)** — a CSV attached from the sample page lands `kind='manual'` with
  SENAITE's "HPLC Graph" type, which the chromatogram gate (and the
  sample_meta minter) couldn't see: they only accepted
  `kind='chromatogram'` (the HPLC-prep push). Both now also accept
  `attachment_type='HPLC Graph'` with a `text/*` content type — symmetric
  with the image arm — so BW-style manual attaches work, and the ~300
  historical CSVs typed by the attachment-type backfill become visible
  too. Non-CSV files typed "HPLC Graph" (chromatogram screenshots) still
  don't qualify: the COA renderer parses CSV. Found on BW-0106.

## v1.12.4 — 2026-08-31

### Fixed

- **Bac Water result entry on the parent (mk1 mode)** — a shadow row whose
  keyword has no vial assignment (BW's Benzyl Alcohol, pH, Fill volume — BW
  samples have never had sub-AR vials; the parent is the bench) is now
  result-enterable without the Manage Analyses "Allow result entry on this
  parent" opt-in. Vial-backed rows (peptide HPLC mirrors, sterility) keep
  the deterrent, and SENAITE read mode is unchanged (its rows carry no
  provenance). Found on BW-0106, the first BW sample through the catalog
  check-in.

## v1.12.3 — 2026-08-30

### Changed

- **Partial-COA deferral is now silent** — when a fully-pending section
  (e.g. sterility not yet run) is left off a certificate, the generate and
  regen responses no longer carry the "Pending section(s) omitted —
  regenerate the COA when results land" notice. The COA presents the
  generated sections as if that's all that's on it. The deferral is still
  logged server-side and still rides the wire's `deferred_sections` key
  (COA Builder's completeness-rule exemption); regenerating after results
  land still adds the section.

## v1.12.2 — 2026-08-30

### Fixed

- **Vial Promote unreachable after a parent retest (mk1 mode)** — the vial
  table's lock map (`isLockedByParent`) was always read from live SENAITE
  line states, and post promote-divergence (1.12.1) a SENAITE line stays
  verified forever, so a retested keyword's vial rows stayed locked with no
  Promote affordance. `/parent-line-states` now takes the page's effective
  read source: in mk1 mode it serves a native map — the canonical tier owns
  any keyword it has ever held (a live canonical row's state locks; live
  canonical gone because a retest is in flight → unlocked), while keywords
  with no canonical history fall back to the live shadow row so legacy
  vials keep their lock — with zero SENAITE reads. SENAITE mode unchanged.

## v1.12.1 — 2026-08-30

### Changed

- **Promote divergence over locked SENAITE lines** — re-promoting a retested
  parent analysis on a senaite-origin family (HPLC, Endotoxin, Sterility-PCR,
  BacWater) no longer 502s when the SENAITE parent line is already
  verified/published (SENAITE cannot retract those). Post read-independence
  the canonical Mk1 row is the certificate authority, so the promote now
  proceeds natively, leaves the SENAITE line as-is, logs
  `senaite_promote_divergence`, and records a `senaite_line_diverged` audit
  event (keyword, SENAITE state + uid, user). All other write-back failures
  (missing line, network, silent rejection) still abort with 502.

## v1.12.0 — 2026-08-30

The read-independence train (PRs #155, #156, #157). Pairs with COA Builder
v2.34.0 — deploy COA Builder first.

### Added

- **COA read-independence (#155)** — with `coa_generation=mk1`, COA
  generation performs zero SENAITE reads: `sample_meta` wire block
  (envelope + attachment descriptors), S2S attachment bytes route
  (service-token), native attachments gate, shadow-backed source resolver,
  native analyte-name and chromatogram-requirement derivations. Fail-closed
  throughout; new env `MK1_PUBLIC_BASE_URL`. Backfill scripts:
  chromatogram snapshots (reclassify + rebuild) and watermark URLs.
- **Partial COAs (#155)** — a fully-pending armed section (e.g. sterility
  not yet run) defers instead of blocking the certificate; the response
  warns "regenerate when results land"; partially-filled sections still
  refuse.
- **Published-parent retest (#156)** — retest works on verified AND
  published parents in mk1 mode; the published value stays citable until
  the retest re-promote supersedes it.
- **Shadow write-through (#157)** — shadow rows carry their SENAITE uid so
  mk1-mode writes (BW result entry, legacy retest) reach SENAITE; unblocks
  re-flipping `sample_details` to mk1 after the shadow backfill re-run.

### Fixed

- Parent retest routed via the dedicated route in mk1 read mode (#156 —
  the "[object Object]" regression).
- Reportable de-selections honoured across the mk1 read flip (#155).

## v1.11.10 — 2026-08-28

### Fixed

- **Receive Sample page loads the ENTIRE due list** — the page fetched one
  fixed page of 200 registry samples (raised once from 50), so every due
  sample past the newest 200 was silently invisible: order 6344's three
  samples sat at position ~235 of 326 and the lab couldn't receive them.
  `loadDueSamples` now walks pages until `total` is reached (empty-page
  break + id dedupe guard against the list shifting mid-walk), and the
  By-Order ExplorerOrder join pages past the integration service's
  200-per-request cap the same way.

### Added

- **Four independent search boxes on Receive Sample** — Order # (partial),
  Client / email, Analyte, and Lot #, AND-combined, filtering both the
  By-Order and By-Sample views entirely client-side over the full due list.
- **Sortable By-Order columns** — Order #, Client / Email, and Created
  headers now click-sort (asc/desc), matching the By-Sample table.
- **Expandable By-Order rows** — a chevron on each order row unfolds its
  samples with Sample ID, analytes, customer lot, and declared quantity.
  Declared qty rides a new `analyte_details` field on `/registry/samples`
  (name + declared_quantity pairs; the names-only `analytes` list is
  unchanged for existing consumers).

### Added

- **Completion checks on Order Status product chips** — the chips from the
  Products toggle now show the green check when a product's lab work is
  done, derived from the analysis states already on the card (result
  submitted / promoted / verified / published; no extra requests).
  Variance chips show no check on the board — Sample Details remains the
  authoritative variance view.
- **Native families now complete everywhere** — heavy metals, fentanyl,
  and Sterility USP 71 chips gain Complete/Pending checks on Sample
  Details AND the board, catalog-driven from each profile's member
  services (a future family added in the admin UI works with no code
  change).

### Fixed

- **Product completion classification survives the mk1 read source** —
  the category partition was service-group-name-based, but registry
  lookups carry no group names (broken since the 2026-08-27 flip):
  STER-PCR and every native-family row silently landed in the HPLC
  bucket, blocking the HPLC check and making Sterility's check
  unreachable. Classification is now keyword-first (group kept as a
  SENAITE-era fallback), with an enumerated analytical-keyword allowlist
  instead of a catch-all — unclassified rows (e.g. moisture) neither
  block nor satisfy any check.

## v1.11.8 — 2026-08-28

### Added

- **Product chips wear their bench colors** — the ordered-product chips
  on the Sample Details / sub-sample header bar and Order Details card
  are colored by each product's fulfillment role via the vial-role
  catalog, matching the boxing lanes and role badges exactly. Role-less
  products keep the previous violet.
- **Products toggle on Order Status** — a new toolbar button shows each
  sample's ordered products as extra-small chips on the cards, in both
  table and kanban views. Payload-derived (zero extra requests), labels
  and colors from the profiles catalog, per-user persistence.

## v1.11.7 — 2026-08-28

### Fixed

- **Searching shows the found order's cards even in hidden columns** — a
  server-side search now overrides the hidden-by-default kanban columns,
  the same way an analysis-state filter does. Without this, searching a
  completed order (whose cards sit in the hidden Published column) found
  the order but rendered an empty-looking swimlane (prod report: 6088).

## v1.11.6 — 2026-08-28

### Fixed

- **Receive-page check-in drives the sample engine touchpoint** (PR #149) —
  `_receive_native_phase` recorded the receive transition but never drove
  the side-by-side engine, stranding `native_status` at its pre-receive
  state for every receive-page check-in. The chokepoint's engine block is
  now the shared `workflow.engine.drive_sample_touchpoint`, called from
  both the bg transition chokepoint and the receive phase.

## v1.11.5 — 2026-08-27

### Changed

- **Order Status board populates in seconds** — mk1-source per-sample
  lookups no longer ride the serialized SENAITE queue (that queue exists
  only to protect single-threaded Zope). Registry lookups now run 12
  concurrent through their own limiter, taking the default board (~370
  samples at ~70ms each) from ~60s of one-at-a-time fetching to a few
  seconds. SENAITE-source lookups keep both the serial queue and the
  3-way limiter, byte-identically. The registry route was verified
  threadpooled (run_in_threadpool) before widening the lane.

## v1.11.4 — 2026-08-27

### Changed

- **Kanban hides Sample Due + Published by default** — the bookkeeping
  ends of the pipeline no longer render unless asked for. A new Columns
  dropdown in the kanban toolbar toggles any column (choice persists per
  user); the flat view's column-header chevrons still work, and the
  grouped swimlane view now honors hidden columns too (it previously
  ignored collapse state entirely). An active analysis-state filter
  overrides hidden columns, so filtering to Published always shows it.
  Existing users' saved filters get the new defaults exactly once; any
  column they re-enable afterwards stays enabled.

## v1.11.3 — 2026-08-27

### Fixed

- **Order Status search axes actually reach the database** — v1.11.2's
  server-side search was a silent no-op: the backend forwarded the four
  axes to the Integration Service only on the customer-scoped branch,
  while the unscoped branch (the Order Status page) called the direct
  fetch that ignores them. Any request carrying a non-empty axis now
  routes through the IS (customer_id omitted — its endpoint treats null
  as all orders), with newest-first ordering to match the browse view.

## v1.11.2 — 2026-08-27

### Fixed

- **Order Status search finds orders older than the newest 200** — the
  Order ID / Sample ID / Analyte / Lot filters now run the IS's
  server-side search axes (debounced, per-axis 2-char gate, same wire
  contract as the customer-scoped list), so the 200-row limit applies to
  MATCHES instead of recency. Previously filtering was purely client-side
  over the newest-200 window, so an older order id (e.g. 5739) matched
  nothing. While a server search is active the open-only default is
  bypassed — old orders are usually complete, and hiding the very match
  the user asked for was the other half of the "order doesn't come up"
  report. Email filtering stays client-side (no IS axis for it).

## v1.11.1 — 2026-08-27

### Added

- **SLA column on the Sample Preps page** — same indicator + breakdown
  tooltip as the Order Status and inbox columns. GET /sample-preps rows
  gain an additive `sla` block (received date, priority, live analysis
  keywords, department) batch-resolved from the lims tables — vial link
  preferred (prep's lims_sub_sample_pk, then vial-id match), parent
  fallback for legacy whole-sample preps. Enrichment is fail-open: a
  lims-side error leaves rows without the block instead of failing the
  list. The FE reuses the shared profile-aware subject resolver
  (priority > profile > group > default).

## v1.11.0 — 2026-08-27

Worksheets performance + inbox SLA column (PRs #141, #142, #143).

### Added

- **GET /worksheets/{worksheet_id}** — one worksheet in the exact list
  shape (staging 404s), so the drawer can resolve a completed or
  deep-linked worksheet without fetching the full history.
- **SLA column on the inbox page** — every vial card shows the Order
  Status page's SLA indicator (dot + over-by/left, colored by tier
  progress) with the full breakdown tooltip (received / tier + resolution
  reason / target / elapsed / remaining). One batched /sla/status per
  inbox payload; multi-department vials show the worst snapshot.
- **Profile-SLA precedence in the shared subject resolver** — the
  worksheet list, drawer, drop panel, and inbox SLA columns now honor
  Task 11 profile tiers (priority > profile > group > default, in
  lockstep with the Order Status resolvers). Fixes usp71 items reading
  the 24h default tier (and showing breached) instead of the Sterility
  USP 71 profile's 14-business-day tier. Tooltips now carry the
  resolution-source line ("Profile SLA — {name}").

### Fixed

- **Worksheet status changes no longer take a minute** — GET /worksheets
  batched from ~10 queries per worksheet (+1 per item) to a constant
  query count (16.9s → sub-second on prod's 1,166 worksheets); the
  drawer, sample-details chip, and inbox page fetch the open filter
  (0.8s) instead of the full history; the prep-status select updates
  optimistically with rollback on error.
- **Dropped heavy-metals items badge as HM, not HPLC** — worksheet items
  carry the vial's own assignment_role and the role pill prefers it over
  the department bench (hm-under-Analytical made department alone
  indistinguishable from hplc work).
- **Identity-convergence guard re-armed** — PR #139's Replace-verify
  keyword comparison classified in the guard ledger (SHRINKING; retires
  on a senaite_uid-match verify), so the guard can catch the next
  unclassified keyword-identity site again.

## v1.10.0 — 2026-08-27

Seam 4 slice 1 (PR #140). Pairs with COA Builder v2.33.0; deploy COA
Builder first.

### Added

- **COA legacy-family rows sourced from Mk1** — when the Data Source map's
  `coa_generation` key says `mk1` (default `senaite`), the COA wire
  document carries a `legacy_rows` block (core HPLC / ENDO / STER-PCR /
  bac-water rows from `list_parent_analyses_senaite_shape`) and COABuilder
  renders from it instead of fetching SENAITE analyses. Skip states
  (retracted / rejected / cancelled) never ride the wire — twin-pinned
  with the COABuilder consumer. Fail-closed on empty row sets and
  unresolvable service origins; drift warning logs when the toggle says
  mk1 but the deployed COABuilder ignored the block.

### Fixed

- **COA source badge on sub-sample pages** — the Actions-menu badge now
  shows SENAITE on `-SXX` pages (that generation path deliberately stays
  SENAITE-sourced regardless of the toggle) instead of overstating the
  toggle label.

## v1.9.1 — 2026-08-25

### Added

- **Profile sections on the mk1 analyses table** — rows group under their
  analysis profile with section headers. Resolution: the sample's frozen
  catalog snapshot first (service-id membership, snapshot order), then a
  display-side keyword classifier for the SENAITE-era families (Core
  HPLC / Endotoxin / Sterility / Bac Water — the legacy profiles'
  membership rows stay empty; they are load-bearing elsewhere), else the
  row renders ungrouped with no header. Labels resolve live from the
  profile catalog; an explicit column sort flattens the sections.
- **Pre-promotion native work is visible on the parent** — the mk1-mode
  main analyses table absorbs the registration-time 'ordered'
  placeholders (heavy metals awaiting the bench, etc.), each reporting
  the furthest-along live vial state; on promotion the row is replaced
  in place by the canonical result. The transitional "Accu-Mk1 Analyses"
  card is senaite-read-mode-only again.
- **Total Declared Qty is editable** on the sample-details Analytes card
  (dual-writes SENAITE + registry; the row renders even when empty so a
  missing total can be set).

### Fixed

- **COA Alias picker survives mk1 read mode** — the registry read path
  now re-derives the analyte↔peptide fuzzy match (and the matched
  abbreviation HPLC slot-matching keys on); this was the last blocker
  for flipping the Sample details data source to Accu-Mk1.
- **Replace-analyte verifies SENAITE's identity add** by re-reading the
  AR instead of trusting the silent 200.

## v1.9.0 — 2026-08-25

### Added

- **Report-only ("informational") spec rules** — a new spec rule kind that
  reports the measured value with no pass/fail verdict; the COA renders it
  as Measured, neutral, and it can never downgrade a conformance verdict.
  Pairs with COA Builder 2.32.0, which must be deployed before or with
  this release.
- **`analytical_vials` — ship N vials, report on M** (heavy-metals
  pooling) — a profile-level cap on how many of its required vials carry
  analyses. Once the cap's worth of same-role sibling vials hold live
  analyses, further vials seed nothing and become custody-only material
  vials (derived "Material for Sxx" badge on the sub-samples list).
  Custody, boxing, and vial counts are unchanged. The cap is
  snapshot-frozen at registration — set it before ordering opens. The
  `hm` role is now boxable.
- **Processor attribution** — `lims_analyses.processed_by_user_id`
  records who ran the Process HPLC that produced the row's result,
  carried by the prep bridge from the HPLC analysis. `analyst_user_id`
  stays the prepper (worksheet assignment); the Analyst cell shows a
  Prepped-by / Processed-by tooltip.

### Changed

- **Receive page works without SENAITE.** The inbox reads the native
  registry (`sample_due`, analytes included) instead of hydrating ARs
  from SENAITE, and check-in is native-first: one native transaction
  (photo capture now hard and atomic, remarks, status + received date)
  decides success, then SENAITE is mirrored best-effort — a SENAITE
  failure is success-with-a-warning and the sample lands in the
  `mk1_ahead` shadow lane. Native status now gates "already received".
- **Analysis History** filters done statuses server-side and paginates
  with Load more — records beyond the old 100-row window are reachable.

### Fixed

- **Service Methods panel** reads real `method_services` links (with a
  linked-method count on the list) instead of the dead SENAITE `methods`
  JSON, which always showed 0 for native services.
- **PEPT-Total auto-fill on single-peptide vials** — the prep bridge had
  no writer for singles (the blend aggregate writer is BLEND-PUR-gated).
- **Duplicate "Accu-Mk1 Analyses" card** on sample details is hidden in
  mk1 read mode, where the main table already shows every canonical
  analysis natively.

## v1.8.6 — 2026-08-24

### Added

- **Inbox sub-chips carry faceted vial counts** — each chip shows how many
  vials clicking it yields (the All chip shows the lane total), computed
  under the currently-active text filters; sibling of the worksheet
  sidebar's item-count badge.

## v1.8.5 — 2026-08-24

### Changed

- **Worksheet-inbox lane sub-chips are catalog-driven.** Any lane whose
  department owns more than one vial role renders one sub-chip per role
  (labeled from the role catalog), replacing the hardcoded
  Endotoxin/Sterility chips and their keyword-category filter. Chips filter
  by the new per-vial `role_tags` — the vial's own role plus rider
  profiles' roles from current custody edges — so rider work (e.g.
  fentanyl riding an hplc host vial) is reachable under its own chip, and
  a new role created in the admin UI gets its sub-chip with no code
  change (heavy metals and fentanyl are the first customers).

## v1.8.4 — 2026-08-24

### Changed

- **Role-flip cleanup re-keyed to custody edges — Department becomes a pure
  org label.** Custody LOSS (host or rider) now clears a lost profile's
  pristine seeded rows even within one department, and a profile HOLDING a
  current custody edge is never cleared by the department diff. The
  department-diff predicate stays for legacy no-edge vials (behavior
  unchanged there). This removes the structural reason the Heavy Metals
  department had to exist separately: after this release, moving the
  heavy-metals services + hm role under Analytical is a plain admin-UI
  edit (the vial-roles seed never clobbers admin department edits, and
  inbox lanes derive from role-owning departments automatically).

## v1.8.3 — 2026-08-24

### Fixed

- **Workflow catalog: publish edges no longer strand or refuse real
  publishes** (burn-in census findings). The publish gate accepts
  analyses at `verified` OR `published` (the publish hook flips
  shadow-mirrored lines to `published` before the sample evaluation runs —
  7 real publishes were refused on that ordering), and
  `waiting_for_addon_results` gains its missing `publish` edge (the state
  had NO out-edges; 7 real publishes stranded `native_status`). Seeded for
  fresh DBs + guarded boot migrations for existing DBs, with live-DB
  effect assertions in the migration test.
- **Parity harness: `contact_senaite_doubled_billing_variant`** — SENAITE
  contact created from the billing company name vs Mk1's COA-profile name
  (UMS Rx cohort); fires only on an exactly self-doubled SENAITE value
  whose base extends the Mk1 name at a word boundary.

## v1.8.2 — 2026-08-24

### Added

- **Parity harness: three arc-era rules + retest-aware pairing** (#123) —
  `date_dual_stamp_skew` (dual-stamped receive/sampled instants ≤60s),
  `native_family_mk1_only` (born-native lines gated on the payload's new
  `service_origin` field), `senaite_retest_superseded_line` with
  most-current-first analyses pairing (equal-rank duplicate live lines stay
  real). Restores the parity gate as a credible read-flip signal after the
  catalog arc. Runtime surface: one additive optional field on
  `SenaiteAnalysis`.

## v1.8.1 — 2026-08-23

### Fixed

- **Parent-verify tee: a published SENAITE line now converges instead of
  502.** The tee treated only `verified` as already-converged; a line at
  `published` (promote minted `parent_to_verify`, nobody verified natively,
  the sample published anyway — prod P-2350/P-2351) fell through to a
  verify attempt that SENAITE silently rejects, so the route 502'd and the
  canonical row could never be signed off. `published` now converges
  exactly like `verified`; active retest lines still take precedence.

## v1.8.0 — 2026-08-21

The catalog arc (PRs #87–#119): the analysis catalog becomes the source of
truth for departments, profiles, vial demand, COA sections, and specs.

### Added

- **Analysis catalog foundation** — departments, analysis profiles, vial
  roles, profile members, admin CRUD UI (#88); catalog change-log +
  snapshot reprovision (S4); department totality (S6).
- **Native COA sections** — parent-tier results render as catalog-driven
  sections on PDF and digital COAs (#89), with display fields: LOQ,
  basis/method/prep chrome, footnotes, `< LOQ` display censoring
  (#105/#106).
- **Catalog-driven order routing, demand seeding and bench** (#90/#91);
  service-id identity for native rows (S3); sample-collision quarantine
  (S8); catalog as the single vial-demand source — cart, checkout, vial
  plan, box labels (S9, #109).
- **Parent analyses table + verification flow** — promote mints
  `parent_to_verify`; verify in Mk1 tees the SENAITE write-back
  (#95/#96/#97).
- **Amendment audit (ISO 7.5.2)** — before/after capture on every analysis
  transition site, including reason-only reportable edits (#98).
- **Native spec ownership + specs editor** — peptide > matrix > wildcard
  tiers, audited writes (#93/#105).
- **Native Manage Analyses, rider vial visibility, methods & instruments,
  Analysis Profiles help guide** (#108/#110–#115).
- **IS catalog registry S2S feed** (#94).

### Fixed

- HPLC blend QTY round-then-sum + slot match by abbreviation (#116).
- Flags flyout UAT fixes (#117); rider-aware manage-analyses restore (#118).

## v1.7.5 — 2026-08-18

### Fixed

- **Variance COA series silently dropped for an analyte whose catalog
  `peptides.name` differs from its identity service title** (PB-0354,
  PB-0272 — TB4 provisioned as `ID_THYMOSINBETA4` "Thymosin Beta-4" while
  peptide 63 is named "TB500 (Thymosin Beta 4)"). `build_variance_replicates`
  / `build_vial_figures` keyed the per-vial series by `peptides.name`, but
  COABuilder looks it up under the name it derives from `Analyte{i}Peptide`
  (`title.split(" - Identity")[0]`), so the slot rendered as a plain single
  value with no mean/SD/n and no "Conforms N/N". The series is now keyed by
  the identity-service title prefix present on the vial, falling back to
  `peptides.name` when a peptide has no identity row. Fleet check on prod:
  191 variance parents, record content byte-identical, keys change on exactly
  the two affected samples. Regenerate PB-0354 (draft) and — with sign-off —
  PB-0272 (published) to pick it up.

## v1.7.4 — 2026-07-31

### Added

- **`GET /samples/{id}/transfer-info`** — transfer lineage readback (was this
  sample created by a transfer; what has it been transferred as). Auth-gated
  like its retest-info sibling; reads the integration-service Postgres
  directly. Degrades to an empty shell only when the transfer migration
  (`w1x2y3z4a5b6`) is unapplied; any other DB failure surfaces as 503 rather
  than a false "not a transfer".

## v1.7.3 — 2026-07-28

### Changed

- **Parity harness: populated M/I title conflicts gated known-expected**
  (`mi_populated_conflict_accepted`) by Handler decision — nothing reads
  these fields mk1-side yet; the 21-row deferred worklist (a real
  ISO-traceability question) is recorded in the vault ("MI Conflict Worklist
  (Read-Flip Deferred)"). Remove the rule + its tests when the
  catalog-driven M/I repair lands. Harness-only; zero runtime impact.

## v1.7.2 — 2026-07-28

### Fixed

- **A translated promote now takes the parent-tier `result_unit` from the
  TARGET service** instead of writing the caller's value verbatim.
  `promote_to_parent` already re-pointed keyword/service/title at the generic
  `ANALYTE-{n}-PUR/QTY` slot for per-substance promotion; `result_unit` was the
  one field still riding from the source vial. The caller sends the source
  row's DISPLAY unit, which falls back to the source SERVICE's unit whenever
  the vial row's `result_unit` is NULL — so the two rogue-seeded services
  `PUR_BPC157` (id=70) and `QTY_BPC157` (id=4), both `unit='text'`, stamped
  `'text'` onto 60 parent rows whose real units are `%` / `mg`. v1.5.6 fixed
  how this rendered; this fixes what gets written.
- Scope is deliberately narrow. The unit is re-derived ONLY when a target
  service actually resolves; an ordinary promote keeps the caller's unit
  verbatim, because some services legitimately vary per sample — `ENDO-LAL` is
  `EU/mg` for a solid and `EU/mL` for a solution — and must not be flattened to
  whatever the seed row says. A resolved target whose unit is NULL still wins
  over the caller: carrying the source's unit across a service change is the
  defect itself.
- **Parity harness: three known-expected rules + uid-first attachment
  pairing** (harness-only, from the 2026-07-25 triage): `attachment_type_
  native_only`, `mi_senaite_placeholder` (allowlist `{'Manual'}` only),
  `canonical_verified_vs_senaite_published` (gated on the mk1 sample
  already being published); attachments now pair on SENAITE uid before
  filename so frozen same-filename snapshots can no longer cross-pair.
## v1.7.1 — 2026-07-28

### Fixed

- **Registry-inspect timestamps render true local time.** Transition and
  shadow-trajectory timestamps are naive-UTC in the DB but were serialized
  without an offset, so the panel displayed raw UTC digits as if local.
  They now carry an explicit `+00:00` (`_iso_utc`), covering the log tab,
  the overview transitions tail, and the side-by-side block.
- **`log matches status` glyph no longer trips on IS order-progress vocab.**
  A newest `worksheet_assigned → analyzing` row (IS-speak, deliberately
  whitelisted OUT of `lims_samples.status` by `heal_sample_status`) made
  the sync check cry wolf on every worksheet-assigned sample (BW-0066
  class). The check now compares against the newest row whose `to_status`
  is real sample review-state vocabulary; IS-vocab rows stay visible in
  the list.

## v1.7.0 — 2026-07-28

### Added

- **Registry-inspect: full-log tab + parity scan** (2026-07-27 spec). The
  admin panel gains `overview | log | parity` tabs: `log` shows the complete
  `lims_sample_transitions` history plus the full shadow-evaluation
  trajectory (`GET /debug/sample-registry/{id}/log`, pure DB); `parity` is a
  button-fired full-payload diff via the `parity_sample_details` harness
  (`GET /debug/sample-registry/{id}/parity`) rendering real / known-expected
  / equal buckets with rule ids. Overview unchanged; both endpoints
  admin-gated, zero writes; the scan never auto-fires.

- **Side-by-side workflow engine** (2026-07-26 spec): Mk1 executes sample-tier
  transitions in parallel — own `native_status` driven by the workflow catalog
  + requirements at Mk1-originated trigger sites (receive, publish, analysis
  cascades). SENAITE untouched and authoritative; all writes additive; env
  kill switch `MK1_WORKFLOW_SHADOW_ENABLED`. Divergence report
  `GET /api/workflow/shadow/summary` = flip-readiness; registry-inspect gains
  a side-by-side block. Deploy: run
  `python -m scripts.seed_native_status --all --apply` (off-hours), then
  verify the summary shows 100% agree on day zero.

## v1.6.2 — 2026-07-25

Stop SENAITE's self-doubled contact name from overwriting mk1's clean value.

### Fixed

- **`contact_title` no longer degraded by a full-field refresh.** SENAITE
  stores the Contacts IS creates with `Firstname == Lastname ==` the COA
  company name, so its `ContactFullName` getter returns the doubled form
  `"X X"`. The IS creation signal supplies the clean single value, making mk1
  authoritative here — but `_populate_basic_info` read SENAITE verbatim, so any
  refresh overwrote the good value with the doubled one. The 2026-07-25
  basic-info backfill degraded 1738 of 1822 rows on a field that is
  user-visible in the sample-details payload; those rows were repaired in prod,
  and this stops the next refresh from re-doubling them.
- `_collapse_self_doubled` is deliberately narrow — it collapses only a string
  that is EXACTLY its own left half repeated once with a single separating
  space. A genuine two-word name (`Levi Fried`), a name that merely repeats a
  word (`Bio Bio Labs`), and an already-clean value are all untouched, so it
  can never eat real data. Idempotent.

### Added

- Parity harness rule `contact_fullname_senaite_doubling`. With mk1 clean and
  SENAITE doubled the two sides can never agree, so the class would otherwise
  sit red forever. Gated on an EXACT doubling of the mk1 value — never on
  "contact differs", so a genuinely wrong contact stays a REAL diff.

## v1.6.1 — 2026-07-25

Shadow parent analyses at registration — closes the fresh-sample gap that
blocked the section-2 read flip.

### Fixed

- **Analyses now shadowed at REGISTRATION**, not only on the first result or
  transition event. The parent-analysis mirror hooks are event-driven, so a
  freshly registered sample had zero shadow rows and `build_native_details`
  returned an EMPTY analyses list in mk1 mode — flipping the read source with
  that open would have hidden pending tests from the bench. The IS creation
  signal (`POST /s2s/lims-samples`) now schedules a best-effort shadow sync of
  the AR's analysis lines via `BackgroundTasks`, so the S2S response returns to
  IS before the SENAITE round trip and a SENAITE failure can never fail the
  registration.
- Same gap also hid analysis lines that were registered and then rejected
  without ever carrying a result (they exist at AR-creation time, so
  registration-time shadowing captures them and the later reject event updates
  the same row).

### Added

- `lims_analyses.parent_mirror.sync_parent_shadows_from_items` — pure-DB
  (no HTTP) upsert of one shadow row per current line, reusing
  `select_current_lines`; idempotent via `mirror_parent_analysis`'s
  get-or-create/update against the live `retested=False` row, so a rider sweep,
  a retry, or the first real result event updates the same row rather than
  adding a second.

### Notes

- One `fetch_parent_analyses` catalog query per newly registered sample — the
  same single call the backfill already makes per parent (~20-30/day); not a
  bulk sweep.
- The existing `scripts/backfill_parent_analysis_shadows.py` healed the
  pre-existing backlog (1791 seen, 555 created, 8632 updated, 0 errors).

## v1.6.0 — 2026-07-24

SENAITE phase-out section-2 read-flip: native parent sample details.

### Added

- **Native sample-details builder** (`sub_samples/registry_details.py`): mk1 read
  mode renders `/registry/sample/{id}/details` 100% from Mk1 tables + the IS DB —
  zero SENAITE HTTP (test-enforced). Default read source stays `senaite`; the
  flip is a per-page Preferences call gated by the parity harness
  (`backend/scripts/parity_sample_details.py --strict`).
- **Native sample remarks** (`lims_sample_remarks`): all three remark entry
  points (receive flow, assign-tab block, sample-details form) write Mk1;
  remarks are READ from Mk1 in BOTH read modes — SENAITE's Remarks field is
  stale by design from this release. Backfill:
  `backend/scripts/backfill_lims_sample_remarks.py` (required at deploy).
- **Native parent attachments** (`lims_parent_attachments`): Select-Vial-Image,
  receive packaging, and chromatogram pushes dual-record natively with frozen
  S3 snapshots; DB-typed download route. Backfill sweep with SENAITE-uid
  adoption: `backend/scripts/backfill_lims_parent_attachments.py`.
- **Nightly parent-mirror reconcile rider** (`MK1_PARENT_MIRROR_RECONCILE_ENABLED`,
  default off, 08:00 UTC).

### Changed

- `lims_analyses.method_id/instrument_id` are Mk1-owned on every row (mirror and
  shadow-backfill no longer write them).
- Parent analysis listing collapses cross-provenance keyword duplicates
  (canonical wins over the mirror's echo shadow).
- Receive hook stamps `date_received` natively (NULL-gated).
- FE attachment helpers prefer the payload's `download_url` (senaite proxy stays
  as fallback).

## v1.5.6 — 2026-07-22

Variance COA quantity unit: single-peptide samples render `mg`, not `mg/mL`.

### Changed

- **Single-peptide variance COAs now render the quantity column in `mg`** instead
  of the `PEPT-Total` blend concentration (`mg/mL`). Follows v1.5.5 (which fixed
  blends to per-analyte `mg`): the per-vial series reports each analyte's measured
  **mass**, so `coa/variance_series.py::_parent_quantity_unit` no longer accepts
  `mg/mL` at all — a single-peptide sample (whose only quantity row is
  `PEPT-Total`) now falls through to the caller's `mg` default, matching the
  COA's own total-quantity figure (e.g. NAD+ P-1463: front page "834.86 mg" vs
  per-vial cells previously "832.42 mg/mL"). The `text` rejection is retained.
  Net effect: the variance quantity column is now `mg` for every sample.

## v1.5.5 — 2026-07-22

Variance COA quantity unit: report per-analyte mass (`mg`).

### Changed

- **Variance COA quantity column now renders `mg` for blends** instead of the
  blend concentration `mg/mL`. Per the lab, the per-vial series reports each
  analyte's measured **mass** (`mg`), so `coa/variance_series.py::_parent_quantity_unit`
  now prefers the per-analyte quantity unit (`mg`) over `PEPT-Total` (`mg/mL`).
  `PEPT-Total` remains a fallback only for single-peptide variance samples that
  carry no per-analyte quantity row (those keep inheriting `mg/mL`). The v1.5.4
  non-unit rejection (a mis-seeded `text` can never reach the certificate) is
  retained. Adjusts the choice made in v1.5.4 before any COA was regenerated.

## v1.5.4 — 2026-07-20

Bug fix for the variance COA quantity unit.

### Fixed

- **Variance COA quantity column rendered a literal `text` unit** (e.g.
  `10.387 text`) for blends. `coa/variance_series.py::_parent_quantity_unit`
  chose the parent quantity unit by returning the first matching row from an
  **unordered** query, so a per-substance analysis service mis-seeded with
  `unit='text'` (`QTY_BPC157`/`PUR_BPC157`) could win the race and poison the
  whole sample-wide quantity unit (every analyte, both `text` and the coin-flip
  `mg`/`mg/mL` split). The selector is now deterministic: it prefers the blend
  concentration (`PEPT-Total`) so a blend renders one consistent unit regardless
  of row order, and rejects any value outside a known real-unit allowlist so a
  mis-seeded `text` can never reach the certificate. Standard COAs were
  unaffected (SENAITE-sourced, header unit) and purity is immune (always `%`);
  this is variance-quantity only.

## v1.5.3 — 2026-07-15

Additive backend feature for the Lab Manager verification agent.

### Added

- **Conformance endpoint (`GET /api/conformance/{sample_id}`).** Runs a
  mirror-only vendored copy of the COA Builder conformance engine
  (`coabuilder@2c95762`, v2.14.8) in-process: fetches the sample's SENAITE AR +
  analyses, applies the same peptide-vs-BW engine selection COA Builder uses, and
  returns per-analyte verdicts. New isolated packages `conformance_vendored/`
  (byte-identical engine, do not edit in place) and `conformance/` (SENAITE input
  adapter + service + route). No change to existing behavior; the only edit to an
  existing file is the router registration in `main.py`. Guarded by a golden
  parity test and an adapter-shape regression test; a devbox `-m parity` gate
  checks the adapter reproduces COA Builder's verdict for the same sample.

## v1.5.2 — 2026-07-14

Double hotfix: vial photos capture square again, and the Sample Preps page
no longer hides older active preps.

### Fixed

- **Vial photo center-square crop restored.** The 2026-06-30 receive-page
  rework replaced the old photo pipeline with a full-frame capture, so vial
  photos landed widescreen (letterboxed-small in the COA's square slot).
  Webcam capture and the file-picker fallback now center-crop to the shorter
  axis at full resolution (no downscale, no enhancement); the live preview
  is `aspect-square object-cover` so operators see exactly what is saved.
  Already-square file uploads pass through byte-identical. Packaging
  capture deliberately stays full-frame 4:3.
- **Sample Preps list: server-side status filtering.** The page fetched the
  newest-100 preps and hid completed statuses client-side, so active preps
  older than the newest-100 window silently vanished from the list while
  staying findable via search (38 hidden in prod at diagnosis: 23
  awaiting-HPLC + 15 on-hold, oldest from April 6). `GET /sample-preps` now
  accepts `exclude_statuses` (comma-separated) applied in SQL before the
  LIMIT; the page requests active preps only with a 500 limit and keeps a
  client-side re-filter for deploy skew.

## v1.5.1 — 2026-07-14

Backend-only hotfix: the mk1-mode worksheets inbox was incomplete/out of
sync because `lims_samples.status` (the registry mirror of SENAITE's
review_state) was not reliably maintained.

### Fixed

- **Receive/publish hooks now heal the registry status.** The Mk1 receive
  and publish paths recorded workflow transitions but never wrote
  `lims_samples.status` — and the IS event sync's dup guard then suppressed
  its own heal because the mk1 log row already "explained" the transition.
  The hooks' background writer now heals the status column in the same
  never-fail session.
- **Status heals are vocabulary-gated.** IS events carry WordPress
  order-progress statuses for some verbs (`worksheet_assigned` →
  `analyzing`) that are not SENAITE review states; healing them poisoned a
  column every read surface compares against SENAITE vocabulary. All heal
  paths now gate on the workflow catalog's sample-state whitelist. The
  transition log still records raw events.
- **One-time sweep script** (`scripts/heal_sample_status_from_transitions.py`,
  dry-run by default) heals rows frozen before the 1.4.0 event-sync
  cold-start cursor from the transition log itself — zero SENAITE load.
  Prod dry-run: 180 heals across 1,581 samples.

## v1.5.0 — 2026-07-14

Sample lot visibility end to end: lot codes on every sample card, lot search
on the Order Status and Customers pages, and a Lot column on the samples
list page.

### Added

- **Lot on sample cards.** Order Status (table + kanban), Customers detail,
  and failed-sample cards show the sample's lot — instantly from the order
  payload's `lot_code`, upgraded to SENAITE's authoritative `ClientLot` when
  the per-sample lookup loads. Blank values render nothing.
- **Lot search box on the Order Status page.** Client-side filter matching
  the payload lot instantly and the loaded SENAITE `client_lot` as lookups
  arrive (same progressive contract as the Analyte filter). Order-level
  semantics: an order stays visible when ANY of its samples matches.
- **Lot search axis on the Customers page.** Fourth debounced input on the
  customer-detail orders search, AND-combined server-side via the new
  Integration Service `search_lot` param (requires IS >= 1.0.9; on older IS
  the axis no-ops rather than erroring).
- **Lot column + filter on the samples list page.** Registry (Mk1) read mode
  serves the lot straight from `lims_samples.client_lot` with a single-table
  ILIKE filter — no extra queries, page speed unchanged. SENAITE read mode
  resolves matching ids from the local mirror, then bounded `getId` fetches.
- **Browser-find-style highlight.** Matched lot text is highlighted with a
  yellow mark on every card and list surface while a lot search is active.

### Fixed

- **27 pre-existing frontend test failures** (flag-hook pollution class) in
  the sample-card and order-row suites, healed via a one-line
  `getWorksheetUsers` test mock.

## v1.4.0 — 2026-07-13

SENAITE phase-out slice 3 (workflow state system) plus two independent
features: an attachment lightbox and a registry-served worksheets inbox.

### Added

- **Workflow state system (phase-out slice 3).** A native workflow catalog —
  states, allowed transitions, and entry requirements for samples and
  analyses — editable on a new admin Settings → Workflow page (form CRUD plus
  a graph view). Every sample state change is now recorded in Mk1's own
  transition log with actor, source, verb, from→to, and real timestamp,
  captured from three sources (Mk1 write hooks, the IS event stream, and
  reconcile drift synthesis) and deduped; a passive observer does the same
  for analysis-state drift at zero extra SENAITE load. Additive and dormant:
  nothing enforces yet, SENAITE remains the workflow authority. Historical
  transitions seed from the IS event stream via an idempotent backfill
  script (labeled `is_seed`, best-effort).
- **Attachment lightbox.** Image attachments on Sample detail open in a
  full-page overlay with type/size/dates/source-vial and uploader/receiver
  names (Mk1-side metadata only), with keyboard navigation between
  attachments.
- **Inbox read source.** The worksheets inbox can now be served entirely from
  the Mk1 registry (`source=mk1`), replacing both SENAITE fetch stages. Wired
  as a two-tier read-source setting (`worksheets_inbox`); the default stays
  SENAITE — flipping is a Preferences change after parity eyeballing.

## v1.3.0 — 2026-07-13

Receiving batch: order-wide packaging photos, phone capture via QR, and
partial check-in.

### Added

- **Packaging photos fan out to the whole order.** A packaging photo saved
  during an order check-in now lands on every sample in the order in one
  transactional call ("Photo added to N samples"). Copies are independent per
  sample — retake/delete on one never touches siblings.
- **QR phone capture for packaging photos.** The packaging tab shows a QR;
  scanning it opens a mobile page where a tech shoots box photos with the
  phone's native camera — no login. Access is a scoped capture token
  (SHA-256-stored, 2 h expiry, revocable, capture-only, frozen to the order's
  samples). Phone shots fan out order-wide and appear on the desktop within
  ~2.5 s. Retake stays desktop-side (delete, shoot again).
- **Partial check-in.** The Complete Check-In button gains a dropdown listing
  the order's samples with checkboxes — uncheck a sample to hold it back
  (e.g. its vials were forgotten); it stays Due with its vials attached and
  checks in later via the existing deferred flow. Unvialed samples show
  disabled ("no vials").

## v1.2.1 — 2026-07-13

### Added

- **Camera selector in the Receive-Sample wizard.** Multi-camera stations can
  now pick which webcam feeds the vial and packaging capture panels (dropdown
  appears when more than one camera is present). The choice persists per
  browser (`wizard-camera-device`); if the saved camera is unplugged the panel
  falls back to the default camera instead of showing "Camera unavailable".

## v1.2.0 — 2026-07-10

Bundles two independent work streams shipped in one release.

**SENAITE phase-out — slice 2 (native parent-analysis mirror).** Parent-sample
**analysis line items** now mirror natively into Accu-Mk1 — **inert by default**
(read-dormant shadow rows; every reader still sources SENAITE until a later
read-flip).

### Added

- **Native parent-analysis mirror (dual-write).** Every parent-analysis mutation
  (result entry, submit / verify / reject / retract / retest, method &
  instrument, analyte replace, publish, add / remove) tees a native
  `lims_analyses` shadow row alongside the SENAITE write. Shadow rows are
  fail-closed: a `senaite_mirror` sentinel keeps them out of every reader's
  allow-list, so they can't reach a COA, variance series, or bench view until a
  deliberate read-flip. The true SENAITE state lives in a new
  `mirror_review_state` column. Full parent lifecycle validated live 0-drift.
- **Backfill / reconcile script** (`scripts/backfill_parent_analysis_shadows.py`):
  idempotent, registry-cursor, one throttled SENAITE query per parent, dry-run
  preview; doubles as a manual reconcile.
- **Registry-inspect analyses column.** The admin registry panel now shows a
  per-keyword shadow-vs-SENAITE sync compare, so drift is observable, not silent.

### Fixed

- **Retract no longer reports a false failure.** SENAITE retract is
  retire-and-replace (the original goes `retracted` and a fresh copy spawns
  `unassigned` with the result carried), not a state flip — the endpoint now
  re-fetches to confirm success instead of falsely reporting "SENAITE returned
  no items."

**Flag System Phase 2 (general tasks + collaboration).** General tasks not tied
to a sample, task foundation (links, due dates), comments v2 (markdown, image
attachments, reactions), comment-body search, filters & saved visibility, Slack
round 2 (interactive actions, daily digest, recurring/scheduled tasks),
state-change watches, and a settings page with user-managed item kinds /
type-bucket board. New prod config required for the Slack/attachment features:
`MK1_SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET`, `MK1_PUBLIC_URL`, `MK1_LAB_TZ`,
and flag-attachment storage (`MK1_FLAG_ATTACH_DIR`, or S3 via the photo bucket).

## v1.1.1 — 2026-07-09

### Fixed

- **Receive-by-order list no longer melts the backend (login outage fix).** The
  per-row expected-vials cell fired ~50 concurrent `box-label-summary` calls
  under HTTP/2, each holding a DB pool connection through a per-sample IS
  fan-out — exhausting the pool (30s `QueuePool` timeout waves) and taking
  `get_current_user`, and therefore login, down with it. The list now makes
  ONE batched `POST /orders/box-label-summaries` per page (bounded 8-thread IS
  fan-out server-side, per-order failure isolation, 100-order cap); the cell is
  presentational. The temporary edge guard on the per-row route can come off.
- **Verification codes read from the IS DB.** COA regeneration mints a new code
  the registry never sees; `/registry/samples` now overlays the active code
  (newest non-superseded primary generation, ingestion fallback) and
  verification-code search resolves via the IS DB — the stored column is only
  an IS-down fallback.

## v1.1.0 — 2026-07-09

First release of the 1.1.x series: the SENAITE phase-out line. Ships the full
read-from-Accu-Mk1 program — **inert by default** (every page still reads from
SENAITE until the Data Source preference is flipped, post-backfill).

### Added

- **Read-source settings + per-page toggle.** Admin "Data Source" Preferences
  pane sets a per-page global default (samples list / sample details); any user
  can override per-session. Sample details reads basic-info registry-first with
  per-field SENAITE fallback (`field_sources`); the samples list renders
  instantly from the registry with one batched SENAITE refresh.
- **Slim SENAITE listing** (`GET /senaite/samples?slim=true`): catalog-brains
  only — in Accu-Mk1 mode a list page load costs SENAITE one catalog query and
  zero object wake-ups (was: full `complete=yes` hydration of every row).
- **Registry-owned analytes.** Replace-analyte now refreshes the sample's
  registry row (the only Mk1-side slot mutation), so the list serves analytes
  registry-native; the background refresh merges workflow state only.
- **Provenance glyphs.** In Accu-Mk1 mode, SENAITE-pulled values are marked —
  per-field on sample details, and on the samples-list State column header.
- **Admin sample-registry debug panel** (dual-write observability): per-field
  registry-vs-SENAITE drift view with a one-click refresh.

### Fixed

- Sample-details registry overlay no longer shadows the live SENAITE
  `review_state` (workflow state is always live).
- `/registry/samples` accepts comma-separated multi-state `review_state`
  filters and prefers `client_title` for the Client column (hide-test parity).

## v1.0.29 — 2026-07-09

### Fixed

- **SharePoint folder crawl no longer OOMs the backend.** Listing the LIMS-CSV root (which grows daily) was unbounded, and the Sample Preps HPLC flows triggered it on dialog open plus a whole-root scan per prep — repeatedly OOM-killing `uvicorn` during lab hours (kernel oom-kill at 6.09 GiB, 2026-07-08).
  - **Backend:** `sharepoint.py` folder listing is now bounded (item / page / wall-clock caps) so a single listing can't crawl for hours; `/sharepoint/browse` reports a `truncated` flag.
  - **Frontend (Sample Preps):** the "Scan HPLC" button (whole-root crawl + per-prep recursive listing) is temporarily disabled pending a bounded rework, and the "Pick HPLC data folder" picker now defaults to the **Local files** tab — the SharePoint browser (and its root crawl) only loads if that tab is selected.

## v1.0.28 — 2026-07-08

### Fixed

- **Slack flag deep links no longer take ~10s to open the thread.** Three compounding causes fixed across two layers (the third, HTTP/2 at the prod edge, shipped as host-nginx config on 2026-07-07):
  - `GET /worksheets` was `async def` with zero awaits — ~2.5s of synchronous DB work running directly on the event loop, freezing every other request behind it (a 32ms flag fetch measured 5.3s behind two in-flight calls). Now a sync `def` handled in the threadpool.
  - The full worksheets list was fetched **twice** per sample-details load — `useWorksheetDrawer` (header badge) and the SampleDetails worksheet chip cached the identical list under different query keys. Both now share one cache entry; drawer mutations also refresh the worksheets inbox/list pages that previously went stale.
  - A `?flag=` deep link now prefetches the flag thread at navigation time, so its fetch leads the boot burst instead of dispatching last from the portaled flyout.


## v1.0.27 — 2026-07-07

### Changed

- **Dropped the SLA column from the by-order receive list.** Rendering it called `useSenaiteLookupMap`, which fired one `/wizard/senaite/lookup` per sample across the entire due list (200+ SENAITE round-trips, ~6.5 MB on load) to compute a verdict that is structurally always "awaiting" for not-yet-received samples. The column, its cell, and the per-sample lookup fan-out are removed; the cheap left-border state tint stays. `OrderSlaCell` is unchanged — the explorer / dashboard / customer pages still use it.

## v1.0.26 — 2026-07-07

### Added

- **Order # / Client search on receive-by-order.** A search box above the By-Order list on the Receive page filters orders by Order #, client name, or client email, with a "no matches" empty state; selection state is untouched by filtering.

### Fixed

- **Instant vial→box moves on the Boxing tab.** Drag, auto-assign, add-box, and delete-box no longer block ~5s on the awaited cache refetch (one SENAITE call per sample) — the UI now updates as soon as the save confirms (<100ms), the remaining box surfaces reconcile in the background, and a "Saving…" indicator shows while a save call is in flight.

## v1.0.25 — 2026-07-07

### Added

- **Order-first check-in + boxing.** Receive samples grouped by WooCommerce order, with an order-scoped boxing workflow: an **Active Boxes** page (Analysis → Boxes) with expand-to-vials and Sample ID / Order # / Box ID search; an order-scoped **Boxing tab** in the Manage Sub-Samples overlay; a **Box column** on the worksheet drawer; a **box chip** on the sample-details header; **ISO-17025 custody events** for box assign/move/remove/store; order-style **`BOX-{order#}-{n}`** labels with a **Print box labels** action; an **`xtra` (Extras)** boxable role; box location-tracking slices 1–2 (`stored_at`/`stored_by`, `GET /api/boxes/active`, `POST /api/boxes/{id}/close`); and an admin-gated **multi-order check-in** toggle (default off). The order Process button opens on the Packaging tab.
- **Canonical basic-info registry (base).** Server-side canonical basic-info population for LIMS samples, with a backfill script for historical rows (new COAs auto-populate).

### Fixed

- Pre-COA order-number sample search now resolves via `order_submissions.sample_results` (was ingestions-only, so nothing showed in check-in).
- Relative-base-safe URL building in `src/lib/api.ts` — `new URL()` threw `Invalid URL` on proxy stacks, silently 404-ing native `mk1://` vial pages.
- Server-side admin gate on admin-only settings keys; packaging-photo download serves a **derived** Content-Type (never the client-supplied value) with `X-Content-Type-Options: nosniff`; `next_box` retries on concurrent-create conflicts (was a 500); vials can no longer be assigned to a closed/stored box; box mutations invalidate every box surface (Active Boxes, header chip, worksheets).

## v1.0.24 — 2026-07-03

### Fixed

- **Flags live-stream no longer buffered at the frontend proxy.** `api/flags/stream` joins the HPLC streams in the frontend nginx's unbuffered-SSE location (which also re-signals `X-Accel-Buffering: no` to the host proxy). Previously the stream fell through to the generic API location and the host nginx buffered it dead — each open tab parked a zombie connection until the browser's per-host pool starved and every page spun (the 2026-07-03 "app not loading" incident; the host side was hot-fixed the same night, this bakes the fix into the image and syncs the `scripts/accumk1-nginx.conf` reference copy).
- **Browsers no longer cache a stale app shell across deploys.** `index.html` is now served with `Cache-Control: no-cache`, so every load revalidates it. Hashed bundle names change with each release, and a heuristically-cached shell pointed at deleted assets (blank page until a hard refresh). Hashed `/assets/` keep their 1-year immutable cache.

## v1.0.23 — 2026-07-03

### Fixed

- **Backend memory no longer climbs ~2 GB/hour during active lab sessions** (the 2026-07-02 "Memory High - Droplet" New Relic alert — host hit 93% before a restart). Every SENAITE-proxying, SharePoint, and COA-resolver request constructed a throwaway `httpx` client, and each construction builds a fresh SSL context with a full CA-bundle parse (~340 kB of allocations — even for plain-http URLs) that the allocator never returns to the OS. All 60 ad-hoc client sites now share one module-level SSL context (`httpx_shared.HTTPX_SSL_CONTEXT`). Measured on an isolated stack: 343.7 → 0.1 kB/call steady-state on the SENAITE lookup endpoint. A new AST-based regression test fails on any future bare `httpx` client construction. Not related to the Flag System (explicitly ruled out — SSE bus is bounded and connection counts stayed flat).

## v1.0.22 — 2026-07-02

### Changed

- **The Flags button count now reflects only flags assigned to you.** The colored per-type chips on the Flags button previously counted *all* open flags of each type across the whole lab; they now count only the open flags **assigned to you**, so the badge is a personal "my work" signal. (The pulse/glow remains the separate "you've been pinged" cue.) Backend-only — the summary endpoint's per-type breakdown is now scoped to the requesting user.

## v1.0.21 — 2026-07-02

### Fixed

- **"Add Type" in Preferences → Flags no longer double-creates on a fast double-click.** The button relied on `disabled` while a create was in flight, but that only takes effect on the next render, so a same-tick double-fire slipped two creates through (after the v1.0.20 slug fix, that produced a phantom extra type — e.g. `new_type_2` *and* `new_type_3` — and could race the slug uniquifier). A synchronous in-flight guard now collapses the burst to a single create and resets once it settles. Frontend-only.

## v1.0.20 — 2026-07-02

### Fixed

- **"Add Type" in Preferences → Flags no longer fails with a 409 after the first type.** The Add button always creates a placeholder labeled "New type" (renamed afterward), so the backend kept deriving the same immutable slug `new_type` and rejecting every subsequent add as a conflict. A label-derived slug now auto-uniquifies (`new_type`, `new_type_2`, …) instead of colliding; an explicitly-provided slug that collides still returns 409 (real user intent). Backend-only — no schema, migration, or data change.

## v1.0.19 — 2026-07-02

### Changed

- **Internal Remarks now render as amber "internal notes."** On the Sample Details page, each lab-internal remark is styled with the warm amber scheme from the Flags user guide (amber tint + left border, light/dark) and an "Internal — not shared with the customer" caption, making it obvious at a glance that these notes never reach the customer (distinct from the separate Customer Remarks card). Frontend-only; the inline card was extracted into a testable `InternalRemarkCard` component.

## v1.0.18 — 2026-07-02

### Added

- **Flags user guide.** A polished, self-contained HTML guide to the Flag System (what flags are, raising/assigning/watching, the status lifecycle, comments & @mentions, the flyout tabs, flags on samples/vials/worksheets, and Slack DM notifications — which are on by default for everyone), linked as a **Guide** button in the Flags flyout header. Built from `docs/guides/flags-system-guide.md` via the existing guide pipeline; served at `/guides/flags-system-guide.html`. Frontend + docs only.

## v1.0.17 — 2026-07-02

### Added

- **Admin edit-user flyout on User Management.** Click a user row to open a right-side slide-out (mirroring the Instruments page) and edit a user's **first name, last name, email, role, and active status**. Save sends only the changed fields via the existing admin update endpoint; editing your own account disables the role/active controls (no self-lockout). The redundant role/active quick-toggle icons fold into the flyout; reset-password stays a row action. Frontend-only — no backend, API, or migration change.

## v1.0.16 — 2026-07-02

### Added

- **Flag System.** A task/thread system on samples, vials, and worksheets: raise Issue or Signal flags, assign them, comment with @mentions, watch threads, and track status (Open → In progress → Blocked → Resolved → Closed). Real-time updates over SSE with a flyout showing Activity, mentions, and unread counts; admin-managed flag types; multi-flag affordances per entity. Internal, all-staff-visible in v1. Additive — new `flags`, `flag_comments`, `flag_events`, and `flag_participants` tables auto-create at startup.
- **Slack DM notifications for flags.** Flag activity can mirror to Slack DMs, with a per-user config card on the Account → Profile page (master toggle, link status, member-ID field, test-DM button, and five per-category toggles: assigned / mentioned / activity-on-flags-you-raised / activity-on-flags-you-watch / status changes). Recipients are computed server-side (assignee / creator / mentioned / watchers, minus the actor). Deep links land on the flagged entity's page and open the thread. **Env-gated — dormant unless `MK1_SLACK_BOT_TOKEN` is set** (zero overhead when unconfigured); optional mixed-domain email resolution via `MK1_SLACK_EMAIL_ALIAS_DOMAINS`. User-supplied text is escaped before Slack mrkdwn interpolation.

## v1.0.15 — 2026-07-01

### Added

- **Local files as a second HPLC data source.** The per-prep HPLC folder picker now has a **SharePoint** tab and a **Local files** tab. The Local tab lets a tech pick a folder on their machine; its `*_PeakData.csv` / `*_DAD1A.csv` files are read in the browser (nothing is uploaded) and processed through the exact same parse / peak / chromatogram / save flow as SharePoint. When a SharePoint browse call is throttled (429), the error offers a one-click switch to the Local tab. A "Local files: &lt;folder&gt;" badge marks local-sourced results for review. Frontend-only; no change to result / purity math.

## v1.0.14 — 2026-06-30

### Fixed

- **Variance COA per-vial series includes the core sub-vial.** `build_variance_replicates` now returns every in-set sub-vial (core + variance) instead of variance-only, gated on ≥1 in-set variance vial (non-variance certs still send nothing), and accepts the core's `promoted`-state rows via `_VIAL_COA_STATES`. This makes the physical sub-vials the single source of truth for the COA's page-3 per-vial table, fixing the P-1094 case where a variance vial at seq 1 dropped a page-3 row. Pairs with COA Builder 2.28.2.

## v1.0.13 — 2026-06-30

### Fixed

- **Numeric analysis results display at 2 dp on sample-details.** A promoted sub-sample value written to the parent AR at full precision (e.g. Fill Volume `9.710267415 mL` on BW-0037-S01) rendered in full on the SENAITE analyses table. `formatNumericResult()` trims only over-precise (>2 dp) numeric results to 2 dp at display; integers, ≤2 dp values, unit-suffixed values, and non-numeric text pass through unchanged. The stored value and the edit draft stay full precision — display-layer only. (Pairs with COA Builder 2.28.1.)

## v1.0.12 — 2026-06-29

### Fixed

- **Endotoxin product-chip completion classifies by keyword, not service group.** Prod has no 'Endotoxin' service group (ENDO-LAL lives under Microbiology), so the chip never went green despite a promoted result (P-0965). Endotoxin/sterility are now keyword-classified, working in prod and dev seeds.
- **Promote no longer 502s on duplicate analysis-service keywords.** `resolve_parent_analyte_target` tolerates duplicate keywords (picks the peptide-bearing row deterministically; fails loudly only if duplicates span different peptides). Fixes "parent slot resolution failed: Multiple rows were found" on PB-0186 TB-500 purity.
- **Analysis-service sync reconciles recreated SENAITE services.** When SENAITE deletes+recreates a service under a new UID, the sync adopts the existing row (same keyword, stale senaite_id) instead of cloning it — preserving result/slot references and preventing duplicate-keyword rows.

## v1.0.11 — 2026-06-28

### Fixed

- **AccuShield completion check now requires the full bundle.** The AccuShield
  product chip's green check fired on the HPLC portion alone; AccuShield is
  "Core + Full Biosafety Suite" (HPLC + Endotoxin + Sterility), so its check now
  turns green only when **every** live parent analysis — HPLC, Endotoxin, and
  Sterility — is promoted. Core (HPLC-only) is unchanged.

## v1.0.10 — 2026-06-28

### Added

- **Order-sourced PRODUCTS section.** The sample parent page's products now come
  from the customer's order (via Integration Service `package` + services),
  with a purchased-vs-assigned amber alert and family vial-assignment history in
  the activity flyout. Header chips sit above the action bar with a green
  completion check per product.
- **Rich hover tooltips for product chips.** Chips use the shadcn `Tooltip` +
  sectioned `font-mono` card (the SLA-breakdown style) instead of native
  `title=`; documented as the default for non-trivial hovers in
  `docs/developer/ui-patterns.md`.
- **Variance indicator on parent + inbox rows.** A sky Layers icon precedes the
  Sample ID wherever a parent has variance-assigned sub-samples — the SENAITE
  sample list parent row (entitlement OR assigned variance subs) and the
  worksheet inbox (parent cards, family-group headers, and the variance
  sub-vials themselves). Backed by an additive `has_variance_subs` aggregate
  flag (no migration).

### Fixed

- **Duplicate Samplevariance product chip.** WordPress sends both the
  `samplevariance` buy-flag and the `variance` data-points dict for one
  purchase; the products builder now renders a single "Variance HPLC" chip
  instead of also rendering a stray "Samplevariance" chip.

## v1.0.9 — 2026-06-26

### Fixed

- Worksheet inbox age showed a negative time (e.g. "-5h -59m") for a just-created
  order. The age timer parsed a timezone-less `date_received` as browser-local
  instead of UTC, putting "received" ~5h in the future. Now parses zone-less
  timestamps as UTC and never renders a negative age.

## v1.0.8 — 2026-06-25

### Added

- **Bulk vial check-in.** Create N identical vials in one step from the Receive
  wizard (Quantity input, 1–50) — one capture applied to all, then run through
  auto-assignment.
- **Edit or retake any vial.** Every sub-sample vial in the wizard is now
  editable (retake photo / edit remarks), not just this-session ones. Delete
  stays limited to this-session vials.
- **Capture controls.** Photo format toggle (JPEG default / PNG) and a
  camera-resolution selector driven by the device's real capabilities, so the
  stored photo is web-appropriate and as sharp as the camera allows; a stale
  resolution the camera can't reach auto-corrects to the highest supported.
- **Worksheet Sample ID search.** The HPLC worksheets list has a search box that
  filters to worksheets containing a given sample.
- **Worksheet link on sample details.** The sample-details header shows the
  worksheet a sample is on (if any) and opens the worksheet flyout on click.
- **Client → customer link.** The client on the sample-details header links to
  that customer's detail page (registered customers only; guest orders unchanged).

### Fixed

- Bulk vial create returned 500 — the route dropped a required argument when
  building the stored filename. Now creates correctly.
- Vial thumbnails in the Receive wizard now refresh immediately after a photo
  retake instead of requiring a page reload.
- Removing, reassigning, or re-prioritizing native (in-house-tracked) worksheet
  vials returned a 404 — the vial's `mk1://` id was mangled in the URL path by
  the proxy. These now key on the worksheet item id and work for all vial types
  (SENAITE-tracked vials were unaffected).
- Finished vials (Micro sterility/endotoxin, variance HPLC) bounced back into
  the worksheet inbox after their worksheet was marked Complete. The inbox now
  excludes terminal done-states and reads the live post-retest row, so completed
  work stays out of the queue.

## v1.0.7 — 2026-06-25

### Added

- **Durable S3-backed storage for sub-sample (vial) photos.** Photos now persist to
  S3 (`accumark-coa-private-west1/sub-sample-photos/{vial}/{uuid}.{ext}`) instead of
  ephemeral container `/data`, ending the loss-on-redeploy risk. Selected via the
  `MK1_PHOTO_S3_BUCKET` env var; falls back to filesystem storage when unset (dev).
  DB pointers (`mk1://{key}`) and the photo route are unchanged — no migration.

## v1.0.6 — 2026-06-24

### Added

- **Core COA + per-vial COAs.** Staff "Regular COA" card renamed to **Core COA**
  (customer-facing name; internal `regular` flag/meta unchanged). The Core COA child
  is emitted on variance sample generation and surfaced on the sample-details page.
  New **per-vial HPLC COA generation** endpoint + "Generate Per-Vial COAs" action and
  a Per-Vial COAs card on sample details (vial figure builder included).

## v1.0.5 — 2026-06-23

### Fixed

- **Replace analyte now works on pre-subsample (pre-vial) samples.** The Replace
  flow raised "parent sample not found" for older samples with no Mk1 vial rows —
  after the SENAITE-side field + identity writes had already run, leaving a
  partial change. It now no-ops the (nonexistent) vial re-mirror for these
  samples, and a new pre-subsample guard blocks the replace (409) before any
  write if the slot's identity or `ANALYTE-{slot}-PUR/QTY` are already
  verified/published in SENAITE.

## v1.0.4 — 2026-06-23

### Fixed

- **COA source resolver now honors SENAITE retests.** A retested analysis left
  in `verified` state alongside its superseded original (common on pre-subsample
  samples) no longer forces a "more than one result — pick a source" block. The
  resolver drops the superseded original (the one another analysis points at via
  `getRetestOfUID`), so the COA generates against the current retest result.

## v1.0.3 — 2026-06-22

### Added

- **Print Order # box labels.** The Print Labels tab can print one box label per
  department (HPLC / ENDO / PCR) for the whole order, showing the order number,
  the department's expected vial count, and the order date — for labeling the
  color-coded department bins. Backed by a new order box-label summary endpoint.

## v1.0.2 — 2026-06-20

### Fixed

- **Worksheet inbox** now shows native vials added to already-received
  (non-container) families; previously they were silently invisible to the
  bench. The parent's own row (vial 1) is kept alongside its native vials;
  container families remain depositories (parent row suppressed).
- **Identity conformance** (variance overlay + COA variance block) resolves
  now that identity Analysis Services auto-link to their peptide on startup
  (migration `9e7a53a`); prior to the link, identity read non-conforming and
  the COA variance series came back empty.

### Changed

- **Variance set** defaults to the first vial (baseline) plus any
  variance-marked vials, instead of every vial; assignment couples membership
  (variance replicates join, non-variance non-first vials drop, first vial
  always stays), and manual overlay selection still applies.
- **Native sub-sample creation** is now the default (`SUBSAMPLE_NATIVE_CREATE`
  defaults on; set `=0` for the legacy SENAITE-secondary path).

## v1.0.1 — 2026-06-17

### Changed

- **Customer Remarks are captured and delivered at *Publish*, not Generate.** The
  lab writes the customer remark after reviewing the generated COA, so `publish-coa`
  now reads the parent's current `customer_remarks` + "Include with Publish?" flag,
  sends them to the Integration Service (which forwards `lab_remarks` to the COA
  email + order-page Lab Remarks button), and stamps `customer_remarks_delivered_at`
  on a successful publish. The generate path no longer stamps delivery. Sample
  details now shows "Delivered to Customer <date time>". (Not rendered on the PDF
  or digital COA — customer comms only.) Requires integration-service ≥ 1.0.1.

## v1.0.0 — 2026-06-16 — Accumark 1.0 Platform Release

First production-stable release of **Accu-Mk1 as the primary LIMS**. This
milestone folds together the multi-vial sub-sample pipeline, variance testing
end-to-end, native Mk1 analyses with a full Manage-Analyses workflow, the
vial-scoped HPLC prep bridge, COA generation, and the Bacteriostatic-Water /
Benzyl-Alcohol order path — the systems that let Accu-Mk1 stand on its own and
begin phasing out SENAITE. Detailed per-area breakdown below; the two
sub-sample sections that follow document the intake foundation this builds on.

### Added — Variance Testing (end-to-end)

- **Per-vial `assignment_kind` (`core` | `variance`)** is the workflow gate, set
  at check-in on the receive wizard's Assignment step. Variance buckets render
  as drop zones beside each core bucket (HPLC / Endo / Sterility); dragging a
  vial in marks it a paid replicate. `variance_verify` requires kind=`variance`;
  promote rejects variance vials (re-assign to core to promote).
- **Lab-side variance override** — the "Variance Testing" box on the Assignment
  step sets the TOTAL vials tested per bucket (≥2; first is the core vial). The
  override merges into the vial plan and is the interim upsell path until the WP
  variance addon ships. Drop zones are entitlement-gated: shown only when there
  is ≥1 paid replicate (or a bucket already holds variance vials).
- **Variance set lifecycle** — membership, lock/unlock (self-service for now),
  and a variance-series COA that reports each replicate plus aggregate stats.
- **Variance indicators** across the dashboard, worksheet inbox vial cards, and
  worksheet drop-panel / drawer rows (Layers icon + "paid N" markers).

### Added — Native Mk1 Analyses & Manage Analyses

- **`lims_analyses` rows seeded per vial** on role assignment, with a state
  machine (`unassigned → assigned → to_be_verified → verified | promoted`) and a
  vial→parent **promote** that rolls a signed-off vial result up to the parent AR.
- **Manage Analyses overlay** — add or remove services on a sample. Removal is
  tiered by impact: pristine rows delete outright, worked-but-unverified rows
  require a retract-confirm (audited reject, restorable on re-add), and
  verified/published/promoted rows are blocked (invalidate/retest first).
- **Bulk overlay** with promote-aware, parent-lock-aware action gating.

### Added — Replace Analyte (wrong-variant correction)

- **Swap the peptide on one analyte slot** of a blend parent
  (`POST …/analytes/{slot}/replace`). Offer-only gate requires the new peptide
  to have a full ID_/PUR_/QTY_ service set; a strong-confirm force-retract clears
  worked/verified/promoted vial rows for the old variant; published results stay
  hard-blocked. Re-mirrors the slot to the new peptide across the vials.

### Added — Customer Remarks (COA delivery)

- **Customer-facing remarks** on a sample with an **"Include with Publish?"**
  toggle and a delivered-on timestamp stamped at COA generation, so remarks
  travel with the COA only when the lab opts in.

### Added — HPLC Prep Bridge (vial-scoped)

- **Sample preps tag to vials** (`sample_preps.lims_sub_sample_pk`); running a
  prep bridges its result into the vial's `lims_analyses` rows. Identity routes
  by **peptide_id catalog lookup** (token-match fallback), purity/quantity to the
  generic services, and **blend aggregates** fill `BLEND-PUR` (mass-weighted) and
  `PEPT-Total` once every per-component PUR/QTY is in. Per-vial chromatograms are
  served from the prep's `hplc_analyses` rows.

### Changed — COA generation

- COA is **variance-aware** and attributes generic purity/quantity to a variance
  vial's sole peptide. Customer-remarks delivery is gated on the include flag.

### Fixed (this release)

- **Variance drop zones no longer steal accidental drops** — gated to ≥1 paid
  replicate; fixes BW-0015 where dragging a vial core→XTRA→back-to-HPLC landed on
  the always-on nested variance zone and silently flipped `assignment_kind`.
- **Samples-list vial count** no longer counts the parent AR as a vial.
- **Prep-bridge identity** routes by peptide_id, fixing fragment-suffixed
  peptides (e.g. `TB500 (17-23 FRAGMENT)`) and the `ID_TB500` vs `ID_TB500-17-23`
  collision; never writes the legacy generic `HPLC-ID` for blends.
- **Seeder** excludes the Endotoxin service group from the HPLC vial mirror, so
  `ENDO-LAL` can't leak onto HPLC vials when Endotoxin is split out for SLA.
- **Retest-aware reads** use the current vial row (`retested=False`) rather than
  `retest_of_id IS NULL`, fixing variance-series and COA reads after a retest.

### Added — Analyte class & Benzyl Alcohol (Phase A)

- **`peptides.analyte_class` column** (`'peptide'` | `'additive'`, NOT NULL DEFAULT `'peptide'`). All existing peptide rows backfill to `'peptide'` on column add. Discriminates non-peptide HPLC analytes from peptides without renaming the table — keeps the existing `Peptide.id` FK plumbing across `CalibrationCurve`, `peptide_methods`, `instrument_methods`, `SamplePrep`, etc. usable for Benzyl Alcohol.
- **Benzyl Alcohol seeded as the first `'additive'` row** via startup migration (`name='Benzyl Alcohol'`, `abbreviation='Benzyl Alcohol'`, `is_blend=false`). Idempotent via `ON CONFLICT (abbreviation) DO NOTHING`.
- **`GET /peptides?analyte_class=peptide|additive`** opt-in query filter. Default unfiltered preserves all existing callers; only the HPLC wizard Step 1 picker uses the filter today.
- **HPLC wizard Step 1 context-filter** ([Step1SampleInfo.tsx](src/components/hplc/wizard/steps/Step1SampleInfo.tsx)). When the SENAITE lookup returns `sample_type === 'Bacteriostatic Water'`, the peptide dropdown shows **only** `'additive'`-class rows (currently just Benzyl Alcohol). All other contexts hide additives so peptide preps stay clean. Manual / pre-lookup default keeps additives hidden.
- **`AnalyteClass` type + `analyte_class` field on `PeptideRecord`** (`src/lib/api.ts`). `getPeptides({ analyteClass })` accepts the optional filter parameter.

### Added — Sub-sample publish guards

- **Hide "Publish Accumark COA" menu item on sub-sample detail pages** ([SampleDetails.tsx](src/components/senaite/SampleDetails.tsx)). The `<DropdownMenuItem>` is wrapped in `{isParent && (...)}` so the option simply doesn't render on `-S\d{2}` pages.
- **Backend 403 on sub-sample publish attempts** ([backend/main.py](backend/main.py) `POST /wizard/senaite/samples/{sample_id}/publish-coa`). Sub-samples inherit `ClientOrderNumber` from the parent via `INHERITABLE_FIELDS`, so publishing one would silently overwrite the parent's COA on the WP order line. Block stays in place until parent/sub linkage is wired through to WordPress.

### Changed — Single-vial check-in policy (revised)

- **First vial of a never-received parent now lands on the parent AR alone** — no `-S01` row created. Sub-samples represent vial 2+. This reverses the earlier "always create -S01" behavior and avoids redundant secondaries on single-vial check-ins. Receive wizard ([useReceiveWizard.ts](src/components/intake/ReceiveWizard/useReceiveWizard.ts)) skips `createSubSample` for the first vial of an unreceived parent and exposes a new `parentReceivedThisSession` flag.
- **Print labels list now includes the parent** when received this session, so the lab gets the parent's label alongside any sub-sample labels in one print pass. ([ReceiveWizard.tsx](src/components/intake/ReceiveWizard/ReceiveWizard.tsx))
- **Wizard sidebar renders the parent as Vial 1** (read-only, with "View details" link). Sub-sample vial labels now display `vial_sequence + 1` so `-S01` shows as "Vial 2" — matching the new single-vial policy where parent occupies vial 1. ([WizardSidebar.tsx](src/components/intake/ReceiveWizard/WizardSidebar.tsx))
- **`onSaveNew` callback returns `{ sampleId: string }` uniformly** (parent OR sub-sample). ([VialPanel.tsx](src/components/intake/ReceiveWizard/VialPanel.tsx), [PrintStep.tsx](src/components/intake/ReceiveWizard/PrintStep.tsx))

### Changed — Vial Panel UI

- **Native `<input type="file">` replaced with a styled `<Button>` + Upload icon** in the camera-failure branch ([VialPanel.tsx](src/components/intake/ReceiveWizard/VialPanel.tsx)). The input is `hidden`; the button triggers it via the existing `fileRef`. Disabled state mirrors `busy` to match the other action buttons.
- **Existing-photo preview** when editing a sub-sample with `photo_external_uid` now fetches and renders the actual image (via `fetchSubSamplePhotoUrl`) instead of a placeholder card. Renders inline in both camera-OK and camera-failure branches when in edit mode without a fresh capture.

### Schema

- New migrations in `database._run_migrations()` (run at backend startup, after the existing sub-samples tables):
  ```sql
  ALTER TABLE peptides ADD COLUMN IF NOT EXISTS analyte_class VARCHAR(20) NOT NULL DEFAULT 'peptide';
  UPDATE peptides SET abbreviation='Benzyl Alcohol' WHERE abbreviation='BA' AND name='Benzyl Alcohol';
  INSERT INTO peptides (name, abbreviation, is_blend, analyte_class, active, created_at, updated_at)
    VALUES ('Benzyl Alcohol', 'Benzyl Alcohol', FALSE, 'additive', TRUE, NOW(), NOW())
    ON CONFLICT (abbreviation) DO NOTHING;
  ```
  See [docs/deploy/2026-05-bw-subsamples-release.md](docs/deploy/2026-05-bw-subsamples-release.md) for the full deploy guide.

### Deferred / post-deploy

- **HplcMethod row + `peptide_methods` + `instrument_methods` links for Benzyl Alcohol** are pending lab-provided method params (RT, wavelength, column, gradient, instruments). BA samples can't be processed through the HPLC wizard until these land.
- **BA calibration curve.** Lab will run BA standards through the existing standard-prep workflow once the method exists.

---

## v1.0.0 — Sub-Samples (intake foundation)

### Added

- **Receive multiple vials per sample as native SENAITE secondaries.** A new grow-as-you-go wizard launches from the existing intake list (or from "+ Add Sub-Sample" on a parent's detail page for the after-the-fact case). The wizard walks the receiver through each vial: live camera preview, capture (preview swaps to a static still with a Retake button), optional remarks, save. Each save creates an `AnalysisRequestSecondary` in SENAITE under the parent (auto-named `<parent>-S<NN>`), uploads the captured photo as an attachment, and lands a row in the new local `lims_sub_samples` table. After saving, a confirmation card with the new sample ID + a "Receive another vial" primary button starts the next vial cleanly. The wizard's bottom-right footer carries [Print labels] (disabled while no session vials exist) and [Finished].
- **Parent sample detail page surfaces sub-samples.** A new "Sub-Samples (N)" section lists each child's vial sequence, sample ID, photo thumbnail (rendered through a new `/api/sub-samples/{id}/photo` proxy that streams the latest SENAITE attachment), received-at, received-by, plus per-row Open and Print Label buttons. Empty when zero children. A companion "Sub-Sample Analyses" section is built but intentionally empty in v1 — populates when the worksheet vial-to-test assignment phase ships. Sections only render on parent pages (sample id without `-S<NN>` suffix).
- **Sub-sample detail header shows parent linkage.** A breadcrumb-style "↳ Sub-sample of `<parent>` · Vial N of M" line sits between the sample ID heading and the Received row. Parent ID is clickable; vial count comes from the parent's children list.
- **`<SampleIdBadge>` shared component, rolled out across ~14 sites.** Auto-derives parent linkage from any `<parent>-S<NN>` ID format, so dropping `<SampleIdBadge id={sample_id} />` into a list cell, table row, or card automatically renders "↳ child of `<parent>`" inline whenever the ID is a sub-sample. Click on the parent portion navigates to the parent's detail; `stopPropagation()` makes it safe inside outer clickable cards. Swapped into COA Explorer, Order Detail Panel, Order Status (Sample / Kanban cards), Add Samples Modal, Sample Prep flyout, Worksheet Drawer Items, Analysis Results, Calibration Panel, and Purity Trend View.
- **Vial-count column on the receive intake list.** Each parent row shows "N received" or "—". TanStack Query per-row with a 60 s stale window.
- **QR-code labels via browser print.** New compact 30 × 15 mm label format: 9 mm QR code on the left, sample ID + WP-order-number on the right (8 pt mono with tightened letter-spacing so 11-character `<parent>-S<NN>` fits without truncation). Replaces the previous Code 39 barcode strip. Print preview hides everything except the labels via visibility-based isolation, so the wizard chrome / SENAITE site shell don't bleed into the printed output. Print Label is also wired into the per-row table button on the parent's Sub-Samples section and a header action "Print Label" on a sub-sample's own detail page. Both reuse a `usePrintLabel` hook + `<PrintLabelPortal>` that mount a single-label `.print-area` off-screen and trigger `window.print()` directly — no wizard round-trip required for reprints.
- **Sample-info panel in the receive wizard sidebar.** Restores the Client / Contact / Sample Type / Order # / Client Sample ID / Client Lot / Profiles / Declared Qty / Date Sampled / analyte chips that the legacy Step 2 receive panel showed, so the receiver retains full sample context while the camera has their attention. The vial panel header also gains a one-line "Client · Peptide · Qty" summary.
- **Backend API.** New `POST/GET/PATCH/DELETE /api/sub-samples` endpoints. `POST` creates the secondary in SENAITE, uploads the photo, copies inheritable parent fields onto the new AR (best-effort per-field fallback for the Plone-isDecimal-validator bug), and inserts the local row. The list response carries a `parent` summary block (sub_sample_count, last_synced_at) so the frontend can show counts without a separate fetch. The `GET /{sample_id}/photo` proxy resolves the AR's most-recent attachment and streams it through the existing auth boundary — the browser never needs SENAITE credentials.
- **Defense-in-depth on sub-sample creation.** Service refuses to create a child if the parent has no `contact_uid` (avoids a downstream 400 the Plone schema validator throws on `update_remarks`); auto-refreshes a stale cached parent UID and retries once before giving up; surfaces SENAITE silent-fallthrough as a structured `502 {code: "secondary_fallout", orphan_uid, orphan_sample_id, ...}` so the frontend can prompt for manual cleanup of the orphan AR (the SENAITE `/delete` route fails for orphans because they auto-receive past `sample_due`).
- **Drift reconciliation.** When the parent detail page renders the Sub-Samples section, the backend checks `last_synced_at` on the cached `lims_samples` row. If older than 5 min, re-fetches secondaries from SENAITE via `search?q=<parent_id>` (the v1 list endpoint silently drops parent-UID filters, so we filter client-side for `<parent>-S<NN>`), inserts any SENAITE-only secondaries into local cache, and warn-logs any local-only rows for human follow-up.

### Schema

- New tables in `accumark_mk1`: `lims_samples` (master sample registry, lazily populated as parents get sub-samples — designed as the seed of the eventual SENAITE-replacement schema with neutral `external_lims_*` columns) and `lims_sub_samples` (one row per vial, FK'd to `lims_samples.id`, unique constraint on `(parent_sample_pk, vial_sequence)`). Migration is additive via `database._run_migrations()` — no Alembic.
- ORM classes `LimsSample` and `LimsSubSample` (the `Sample`/`samples` names were taken by the existing HPLC-job-samples model). Convention: new LIMS-side tables use the `lims_` prefix.

### Changed

- The wizard's first vial of a never-received parent fires both the existing `/wizard/senaite/receive-sample` endpoint (parent state transition + WP comms — unchanged) AND the new `/api/sub-samples` endpoint, in that order. Subsequent vials and after-the-fact additions only call `/api/sub-samples`. The frontend orchestrates this; the backend service does not.

### Known limitations

- **Decimal-quantity fields don't inherit to children.** SENAITE/Plone-5's `isDecimal` validator rejects strings, ints, and floats from Python 3 clients on `Analyte{N}DeclaredQuantity` and `DeclaredTotalQuantity` (always returns "expected 'string'" regardless of type sent). All other custom fields inherit; quantities can be set manually in the existing UI until the validator is fixed server-side.
- **Worksheet inbox sub-sample handling deferred** to its own phase. Sub-samples currently appear individually in the worksheet inbox alongside parents, which is acceptable for v1 but will need grouping work as samples-with-2–6-vials become common.
- **Sample list grouping (parent rows expandable to children) deferred.** Nice-to-have; out of scope for v1.

## v0.38.0 — 2026-06-02 — Order Status page filters & Kanban refinements

### Added

- **Multi-select stage filters** on the Order Status page — stage chips now toggle
  independently (OR-matching) instead of single-select, via the pure
  `toggleFilterKey` helper (`src/components/explorer/order-filters.ts`, unit-tested).
- **SLA at-risk toggle** ("⚠ SLA at-risk") — narrows the list to amber + red orders
  through a `displayedOrders` memo; empty-state copy clarified when it matches none.
- **Client-side analyte filter** — a text input matching each card's displayed
  analysis names (case-insensitive), composing (AND) with stage / SLA / text filters
  across both table and Kanban views.

### Changed

- **Kanban refinements** — "Pending" hidden everywhere (removed from columns and
  state buttons; stale `pending` stripped from persisted filters); flat-Kanban
  columns are now collapsible (persisted `collapsedKanbanCols`, per-column chevron);
  the SLA indicator moved to its own full-width card row.

## v0.37.1 — 2026-06-02 — Bottlenecks bar order fix

### Fixed

- **Bottlenecks report** — phase bars now render in workflow sequence (Ordered →
  Received → Submitted → Verified → Published) instead of slowest-first, so
  `Submitted → Verified` sits in its correct position. Header relabeled to
  "process order"; the Slowest Phase summary card still highlights the worst
  phase. (The phase table below was already in sequence.)

## v0.37.0 — 2026-06-02 — Check-In Times & Bottlenecks reports

Two new analytical reports in the Reports area, built on the same thin-backend /
client-aggregation pattern: the backend extracts raw rows, the browser does all
timezone-dependent bucketing and aggregation so the period selectors recompute
without a refetch.

### Added

- **Check-In Times report** (`GET /reports/checkin-times`,
  [CheckInTimesReport.tsx](src/components/reports/CheckInTimesReport.tsx)). Check-in
  volume and time-of-day distribution from `worksheet_items.date_received` (the
  SENAITE sample-received timestamp, accumark_mk1 DB), deduped by `sample_uid` so
  counts reflect samples not analyses. Date-range selector (1M/3M/6M/1Y/ALL),
  summary cards (total, average time of day, busiest hour, busiest weekday), a
  by-day / by-hour bar chart with off-hours (before 9, after 17) dimmed and an
  average reference line, and a searchable raw list. All time-of-day bucketing is
  browser-local; raw UTC is returned from the server.
- **Bottlenecks (phase turnaround) report** (`GET /reports/turnaround`,
  [TurnaroundReport.tsx](src/components/reports/TurnaroundReport.tsx)). Systemic
  view of where time goes across SENAITE milestones (Ordered → Received →
  Submitted → Verified → Published), reading `sample_status_events` ⋈
  `order_submissions` from the integration DB (`accumark_integration`). Ranked
  horizontal bars slowest-first showing median per phase with a lighter p90 tail,
  summary cards (total median turnaround, slowest phase, cohort size), a per-phase
  table, period selector by received date, and a "Hide test orders" toggle.
  Calendar (wall-clock) time; `partial_submit`/`partial_verify` folded into
  Submitted/Verified.
- Reports sidebar gains **Check-In Times** and **Bottlenecks** sub-items.

## v0.36.0 — 2026-06-01 — SLA tracking & coverage

End-to-end SLA (turnaround-time) tracking: a configurable tier model, a
business-hours + holiday-aware elapsed/remaining engine, and SLA indicators on
every surface where staff previously saw hardcoded "Age"/"Processing Time"
fields.

### Added

- **SLA tier model.** New `sla_tiers` table (configurable `target_minutes`,
  `business_hours_only`, `amber_threshold_percent`, single-`is_default` tier,
  seeded at **48h (2d)** on a fresh DB) plus
  `sla_priority_tiers` (priority→tier overrides, global or scoped to a service
  group) and a `service_groups.sla_tier_id` column for per-group tier assignment.
  Resolution precedence: `(priority, group)` > `(priority, all groups)` > group's
  own tier > default. All schema applied via idempotent startup DDL in
  [backend/database.py](backend/database.py) — no manual migration step.
- **Business-hours + holiday-aware SLA engine.** [backend/sla_engine.py](backend/sla_engine.py)
  `compute_business_minutes` counts only configured business hours, skipping
  weekends and lab holidays; [backend/holidays_us.py](backend/holidays_us.py) supplies
  US federal holidays. New `business_hours_config` table + `lab_holidays` (seeded
  with the federal set on first run).
- **`POST /sla/status`** batch endpoint returning `{target, elapsed, remaining,
  breached}` per keyed item, with a `now_override` mode that freezes elapsed at a
  sample's publish date for historical "took Xh / Met / Missed" display.
- **Business Hours pane** in Preferences — schedule editor, lab-holiday CRUD, and a
  generate-US-federal-holidays action.
- **SLA indicators across the app**, replacing prior hardcoded aging fields:
  - Order list, **OrderExplorer**, and **OrderDashboard** SLA columns (replacing the
    hardcoded "Processing Time" / orange "Age" columns).
  - **Worksheet & Inbox** SLA age indicators (`SlaAgeIndicator`) replacing the
    hardcoded 24h/48h "AGE" field across WorksheetDrawerItems, WorksheetDropPanel,
    WorksheetsListPage, InboxSampleTable, and InboxServiceGroupCard.
  - **Sample Details** header indicator + per-analysis-row SLA cell.
  - Customer detail orders show SLA via the shared order row.
- **Multi-tier support** — a sample whose analyses span multiple service groups
  resolves one tier per group; order/worktime surfaces aggregate to the worst.
- **Shared `useSenaiteLookupMap` hook** — the per-sample SENAITE-lookup chain,
  previously duplicated inline in OrderStatusPage + CustomerStatusPage, extracted
  and reused by the explorer/dashboard SLA columns (exposes `isFetching` +
  `lastCachedAt` for "Updated X ago" headers).
- **Received date/time as the first field of the SLA breakdown tooltip** — the SLA
  clock start now leads the hover breakdown (`Received: …`) on every surface that
  hosts it, rendered with the same formatter as the sample page's "Received {date}".

### Changed

- **OrderStatusPage + CustomerStatusPage** rewired onto the shared
  `useSenaiteLookupMap` hook (deleted their inline lookup copies — pure DRY).
- Refreshed the SLA business-hours preference hint to describe the live behavior
  ("Counts only configured business hours, skipping weekends and lab holidays").

### Fixed

- **`WorksheetsListPage` avg-age KPI render purity** — seed `now` once via
  `useState` initializer instead of calling `Date.now()` in render; re-enabled
  React Compiler analysis for the file.

## v0.31.1 — 2026-05-04 — Bac Water analyte support (Wave 1)

### Added

- **`peptides.analyte_class` column** (`'peptide'` | `'additive'`, NOT NULL DEFAULT `'peptide'`). All existing peptide rows backfill to `'peptide'` on column add. Discriminates non-peptide HPLC analytes from peptides without renaming the table — keeps the existing `Peptide.id` FK plumbing across `CalibrationCurve`, `peptide_methods`, `instrument_methods`, `SamplePrep`, etc. usable for Benzyl Alcohol.
- **Benzyl Alcohol seeded as the first `'additive'` row** via startup migration (`name='Benzyl Alcohol'`, `abbreviation='Benzyl Alcohol'`, `is_blend=false`). Idempotent via `ON CONFLICT (abbreviation) DO NOTHING`.
- **`peptide_analytes` row for Benzyl Alcohol** auto-seeded so the Import Curves dialog populates BA. Joins to the SENAITE-synced `analysis_services` row with keyword `Benzyl_Alcohol_Assay`; silent no-op if the service hasn't synced yet (retries on every backend startup).
- **`GET /peptides?analyte_class=peptide|additive`** opt-in query filter. Default unfiltered preserves all existing callers; only the HPLC wizard Step 1 picker uses the filter today.
- **HPLC wizard Step 1 context-filter** ([Step1SampleInfo.tsx](src/components/hplc/wizard/steps/Step1SampleInfo.tsx)). When the SENAITE lookup returns `sample_type === 'Bacteriostatic Water'`, the peptide dropdown shows **only** `'additive'`-class rows (currently just Benzyl Alcohol). All other contexts hide additives so peptide preps stay clean.
- **`AnalyteClass` type + `analyte_class` field on `PeptideRecord`** (`src/lib/api.ts`). `getPeptides({ analyteClass })` accepts the optional filter parameter.

- **File picker fallback in receive sample intake** ([PhotoCapture.tsx](src/components/intake/PhotoCapture.tsx)). When the camera fails to initialize (no device, permission denied, or device in use), the error block now offers a **Choose File** button alongside **Try Again**. The picker accepts any `image/*` file and runs it through the same 500x496 preview pipeline as the camera path (center-crop to square + step-down). Lets a tech complete intake from a phone photo or scanned image when no webcam is attached.

### Fixed

- **`_run_migrations()` per-statement isolation.** A failure in one ALTER no longer halts subsequent statements — each runs in its own try/except with `migration_skipped` warning log + rollback. Previous bulk try/except masked silent migration drops on fresh-upgrade paths.
- **SSE curve-import failures now surface in the dialog** instead of failing silently with only a small "Failed" badge.
- **CoA publish from `ready_for_initial_review` warns instead of errors** ([backend/main.py](backend/main.py), [SampleDetails.tsx](src/components/senaite/SampleDetails.tsx)). The local CoA + IS publish have already succeeded by the time SENAITE workflow advances; failing the whole operation with HTTP 502 was misleading. `publish_sample_coa` now returns `success=True` with a `warning` field describing the SENAITE state lag for pre-publish states. The frontend renders it as `toast.warning` while keeping the console row green. Truly unexpected states (other than `ready_for_initial_review`) still raise HTTP 502.

### Deferred to Wave 2

- Sub-Samples (Phase 24), Vial Assignment Step, Phase 2 highlight, samples-list collapse, sub-sample publish guards. These live on `feat/vial-assignment-step` and ship in a follow-up release once Wave 1 has settled.

## v0.31.0 — 2026-04-26

### Added

- **Retest visibility on the sample detail page.** When a sample is itself a retest, a violet alert strip now sits at the top of the sticky header band: `↻ Retest of <source_sample_id> · WP order #<n> · <date>`. The source sample ID is a button that navigates to the source sample's detail page. Inverse view too: when a sample has been retested by other samples, an inline `↳ Retested as: <list>` pill appears next to the Received-time/Client line in the header, with each retest sample as a clickable navigation button. Driven by a new `GET /samples/{sample_id}/retest-info` endpoint that queries the integration-service Postgres directly (one indexed lookup + one JSONB lateral expansion against `order_submissions`).
- **Retest events in the activity timeline.** Two new event types added to `GET /samples/{sample_id}/activity`:
  - `retest_created` (accent / `↻`) — fires for retest samples at their order's `created_at`. Label: `Retest of <source> created — order #<n>`.
  - `retested_as` (warn / `↪`) — fires on the original sample, one entry per forward-chain retest. Label: `Retested as <new_sample_id> — order #<n>`.
- Both events sourced via JSONB lateral expansion on `order_submissions.payload->'samples'` (matching `retest_of_senaite_id`) joined to `os.sample_results` for the new senaite_id. No migrations — uses existing schema.

## v0.30.2 — 2026-04-26

### Fixed

- **Partial-publish no longer toasts "Regen failed" when add-on tests are pending.** `publish_sample_coa`'s post-transition guard previously allowlisted only `published` and `to_be_verified`; samples with sterility/endotoxin (or other SENAITE add-on analyses) outstanding land in `waiting_for_addon_results` after the `publish` transition fires, which the guard treated as a silent rejection and surfaced as a 502. The COA was already live (Integration Service had published it, the verification code was written, SENAITE accepted the transition into the addon-pending state) — staff just saw a confusing error and a refresh "fixed" it. `waiting_for_addon_results` is now an accepted post-transition state. Genuine silent rejections (`verified`, `sample_received`, etc.) still surface as 502s.

## v0.30.1 — 2026-04-25

### Changed

- **VERIFIED ClickUp column no longer triggers customer-facing completion.** The `verified` column now maps to internal `in_process` instead of `completed`. The completion email + $250 coupon + stepper-step-3 now fire only when the card moves to the Closed-group `added to accumk` column (= compound is actually live in the catalog). The lab tech's "testing finished" signal still drives the internal pipeline; customers just don't see "Complete" until it's real.

### Fixed

- **Coupon code now reaches the customer's request-detail page.** The completion side-effect that issues the $250 single-use coupon runs in a background thread *after* the original status-transition relay to wpstar has already fired. Without a follow-up sync, the wpstar snapshot stayed at `wp_coupon_code=NULL` and the "$250 coupon waiting" banner had no code to display. `run_coupon` now triggers a data-only relay (`send_email=False`) once the coupon lands in Postgres so the snapshot picks up the code and the detail page renders it. `relay_status_to_wp.run_once` includes `wp_coupon_code` in the forwarded payload.

## v0.30.0 — 2026-04-24

### Customer Peptide Request Submission + Retraction (Web Portal)

- **Feature:** Backend support for the customer-facing peptide-request portal flow on accumarklabs.com.  Customers can submit a new peptide-test request from `/portal/new-peptide-request/`; integration-service forwards to Accu-Mk1's new `POST /peptide-requests` endpoint, which inserts a row in the `peptide_requests` table and inline-creates a ClickUp card for the lab team to triage.
- **Feature:** Customer retraction — `POST /peptide-requests/{id}/retract` hard-deletes a pre-approval (or rejected) request, drops a "Customer retracted" comment on the ClickUp task, and moves the card to the new RETRACTED column.  Gate is authoritative on the backend (status must be `new` or `rejected`); stale-snapshot retract attempts surface as 409 envelopes.
- **Feature:** ClickUp column-map adds the `RETRACTED → retracted` mapping so the webhook handler tolerates inbound events for the new column.
- **Feature:** ClickUp client gains `post_task_comment(task_id, body)` and `set_task_status(task_id, status)` helpers used by the retraction flow.
- **Feature:** ClickUp APPROVED column is wired into the status map (column added on the list this cycle).
- **Endpoints (internal, X-Service-Token):** `POST /peptide-requests`, `GET /peptide-requests`, `GET /peptide-requests/{id}`, `GET /peptide-requests/{id}/history`, `POST /peptide-requests/{id}/retract`.  Plus admin `GET/POST /admin/clickup-users/...` mapping endpoints and `GET/POST /lims/peptide-requests/...` for in-app sync.
- **DB:** New `peptide_requests` table (UUID PK, status enum, customer wp_user_id + email/name, ClickUp task id, idempotency key, audit timestamps) and `peptide_request_status_log` table for transition history.
- **Tests:** +12 new tests covering the retract route (gate, ClickUp failure isolation, both retractable statuses, missing-row 404, auth) and the ClickUp client helpers.

## v0.29.0 — 2026-04-24

### Customer-Facing Analyte Aliases on COA

- **Feature:** Approved display aliases per peptide (managed in Peptide Config → Aliases tab) and per-sample alias picker on the sample-details ANALYTES card.  When a pick is active, the COA renders the alias instead of the real peptide name on the digital badge, IDENTITY / QUANTITY / PURITY rows, blend identity header, and the PDF peptide title.
- **Backend:** New `peptides.display_aliases` JSON column and `sample_analyte_aliases` table (`senaite_sample_id`, `slot`, `alias`, user-audit fields).  New endpoints `GET|PUT|DELETE /wizard/senaite/samples/{id}/analyte-aliases[/{slot}]`.
- **Wiring:** `generate-coa` and `regen-primary-coa` now include `analyte_display_names` in the COA Builder `/process` body when picks exist; the body is omitted when none are set so historical behavior is unchanged.
- **Conformance unchanged:** The real peptide name still drives identity matching — aliases only affect what the client sees on the COA.  Alias text is denormalized into `sample_analyte_aliases` so pruning a peptide's approved list later never retroactively invalidates a historical pick.

### Partial Publish When Tests Are Still Pending

- **Fix:** `publish-coa` now accepts `to_be_verified` as a valid post-transition SENAITE state, restoring the lab workflow where a COA is issued with currently-verified results (HPLC, endotoxin) while slower tests (sterility, ~14 days) are still running — the VerificationCode is already written to SENAITE and IS has already marked the generation published, so the client-facing COA is live.  A second publish runs when the final results come in.  Silent rejections for other states (`sample_received`, `open`, etc.) still surface as 502 errors.

### Senaite Publish Silent-Rejection Detection (PB-0050 fix)

- **Fix:** `publish_sample_coa` now re-reads `review_state` from the SENAITE response after POSTing the publish transition and raises **502** if the sample isn't actually in `published` (or `to_be_verified` per the partial-publish path above). Previously SENAITE returned 200 OK even when it silently refused the transition, so the verification code was minted on the integration-service side while the sample stayed unpublished in SENAITE — the failure mode that produced the PB-0050 ghost state.
- **Fix:** Accept `published` as a valid post-transition state for retried publishes (idempotency — the transition was already applied on a previous attempt that timed out client-side).

### Sample Details Badge + Per-Item Regen

- **Fix:** Sample Details right-column badge no longer shows "Generated" on a sample whose primary is actually `Published`. The page used to fetch only 10 newest COA generations and client-side `find()` the published primary; on samples with many regens × additional COAs (P-0453 had 45 rows), the published primary fell outside the window and the lookup returned undefined. Companion change in integration-service sorts primaries first in the response, so the active primary is always in the default page.
- **Feature:** Per-item Regen & Republish button on each additional COA card in Sample Details for ops correction. Enabled whenever a config has been generated (so re-generation is always reachable, not just when status is "published" or "wp_failed"). Refreshes the additional COAs list after the primary regen completes.
- **Fix:** Refresh additional COAs in the sidebar after a primary regen so newly-superseded children are reflected immediately without a hard reload.

## v0.28.10 — 2026-04-15

### Standard Prep Vial Data

- **Fix:** Backend now stores per-vial actual concentrations in `vial_data` for standard preps — previously only populated for blends
- **Result:** Standard calibration curves use gravimetric actual concentrations directly from the prep instead of parsing filenames

## v0.28.9 — 2026-04-15

### Standard Curve Gravimetric Correction Fix

- **Fix:** Standard preps with `target_conc_ug_ml = NULL` (all current standards) now infer the correction from the highest filename concentration level instead of silently defaulting to ratio=1
- **Fix:** Removed silent fallbacks — missing `actual_conc_ug_ml`, inferred correction ratios, and vials missing actuals now surface warnings in the UI
- **Reported on:** P-0475 (Kisspeptin-10) — concentrations were showing uncorrected nominal values (1, 10, 100, 250, 500, 1000) instead of actuals

## v0.28.8 — 2026-04-14

### Calibration Curve Fixes

#### Standard Curve — Actual Concentrations
- **Fix:** Single (non-blend) standard calibration curves now use gravimetric actual concentrations instead of nominal values from filenames
- **Fix:** Applies correction ratio (`actual_conc / target_conc`) to all standard points, accounting for weighing variance in the stock solution
- **Fix:** Blend calibration curves now prefer `actual_conc_ug_ml` over `target_conc_ug_ml` per vial (with fallback)

#### HPLC Processing — Instrument-Matched Curve Selection
- **Fix:** Auto-selected calibration curve now matches the sample prep's assigned instrument — previously grabbed the first active curve regardless of instrument, causing wrong-instrument curve selection (e.g. 1290b curve used for a 1290a sample)
- **Fix:** Applies to both single and blend sample processing paths

## v0.28.6 — 2026-04-11

### Digital COA Embed, Per-Instrument Calibration, UX Fixes

#### Digital COA
- **Embed:** AccuVerify badge rendered inline on Sample Details page under Generated COAs — no more navigating away to verify
- **Theme-aware:** Badge automatically matches the app's light/dark mode setting
- **Environment-aware:** Loads embed script from the active WordPress environment (local DevKinsta vs production)

#### Calibration Curves — Per-Instrument Starring
- **Fix:** Starring a curve now only deactivates curves on the same instrument, not all curves for the peptide
- **Fix:** HPLC analysis and wizard sessions now look up the starred curve matching the request's instrument — no silent fallback to wrong instrument
- **Error messaging:** Clear error when no starred curve exists for a specific instrument (e.g. "No active calibration curve for peptide 'BPC-157' on instrument '1290b'")

#### Samples List
- **Analytes column:** New column showing analyte peptide names as labels, with Enter-to-search filtering
- **Search UX:** All column search fields now require Enter to execute (no more auto-search on every keystroke)
- **Clear button:** Inline X icon appears in search fields after a search is committed

#### HPLC Processing
- **Fix:** Blend auto-fill "Peptide Total Quantity" now correctly uses the sum of all analyte quantities instead of the first analyte's individual value
- **Fix:** Blend-level aggregate analyses (Blend Purity, Peptide Total Quantity, Peptide ID) can no longer be claimed by per-analyte mappings

#### Sample Prep Wizard
- **Fix:** Step 1 vial label now shows "Autosampler vial" for regular preps and "scintillation vial" only for standards

## v0.28.2 — 2026-04-03

### Method-Instrument Many-to-Many & Identity Fix

#### Identity Check
- **Fix:** Single-peptide standard injection files (`_Std_PeakData.csv`) now correctly used as identity RT reference — previously fell back to calibration curve RT (different method) causing false DOES NOT CONFORM

#### Method-Instrument Relationship
- **Schema change:** Methods can now be shared across multiple instruments (M2M junction table replaces single FK)
- **Migration:** Automatic data migration on startup — existing method-instrument links preserved
- **Methods page:** "All" tab shows every method; per-instrument tabs filter by individual instrument
- **Instruments column:** Color-coded instrument tags on each method row
- **Bulk assign:** Select multiple methods via checkboxes and assign to an instrument in one click
- **Instrument sync:** Auto-parses title for model/brand/type (e.g., "HPLC 1290b" → model=1290, brand=Agilent) and backfills missing fields on existing instruments
- **Worksheets list:** Shows completed/total prep count per worksheet

## v0.28.0 — 2026-04-01

### Worksheet Feature Milestone

#### Phase 15: Foundation
- **Service Groups admin**: Create, edit, delete service groups with color-coded badges; assign analysis services to groups via checkbox membership editor
- **Analyst assignment**: View and assign analysts from AccuMark's local user list (SENAITE Analyst field is read-only)
- **Navigation**: Worksheets section accessible under HPLC Automation in sidebar (Inbox + Worksheets sub-items)

#### Phase 16: Received Samples Inbox
- **Live inbox**: All SENAITE received samples displayed in a polling queue (30s refresh) with aging timers and SLA color coding (green <12h, yellow 12-20h, orange 20-24h, red >24h)
- **Inline assignment**: Set priority (normal/high/expedited), assign tech, and set instrument per sample directly in the table
- **Bulk actions**: Select multiple samples via checkboxes; floating toolbar for bulk priority, tech, instrument, and worksheet creation
- **Worksheet creation**: Create worksheet from selected inbox items with stale-data guard (validates samples are still in received state)
- **Expandable rows**: Click to view analyses grouped by service group with color badges

#### Phase 17: Worksheet Detail
- **Floating clipboard drawer**: Global FAB button opens a slide-out drawer with full worksheet detail from any page
- **Worksheet management**: Edit title/notes, assign tech, add samples via mini inbox modal, remove items, reassign items between worksheets, mark complete
- **Start Prep**: Navigate from worksheet item directly to Sample Prep wizard with pre-filled fields
- **Multi-worksheet tabs**: Switch between open worksheets within the drawer
- **Completion tracking**: Records who completed a worksheet and when

#### Phase 18: Worksheets List
- **Worksheets overview page**: Table showing all worksheets with title, analyst, status badge, item count, priority breakdown, and oldest item age
- **KPI row**: Four stat cards — Open Worksheets, Items Pending, High Priority count, Average Age — computed live from current data
- **Filtering**: Status tabs (All/Open/Completed) with server-side filtering; analyst dropdown with client-side post-filter
- **Click-to-detail**: Row click opens the worksheet clipboard drawer
- **Completed timestamp**: Completed worksheets display their completion date/time in the list

## v0.27.7 — 2026-03-31

### Fix: Chromatogram upload to SENAITE

- **CSV instead of PNG**: Chromatogram data is now uploaded to SENAITE as a `.csv` file (time/signal columns) rather than a rendered PNG image
- **COA rendering fix**: Removed `RenderInReport=True` flag that was causing the chromatogram to render in the sample image slot on PDF COAs
- The in-app chromatogram preview is unaffected — only the SENAITE attachment format changed

## v0.27.5 — 2026-03-30

### Chromatogram Image for SENAITE

- **Chromatogram rendering**: HPLC chromatogram images are now rendered server-side via the Integration Service using the same matplotlib renderer as the COA Builder — matching style, peak labels, DAD header text, and Harmony Peptides watermark
- **SENAITE submit preview**: When navigating to the Submit to SENAITE step, a rendered chromatogram preview is shown inline
- **Auto-upload to SENAITE**: After auto-filling results, the chromatogram PNG is uploaded to SENAITE as an "HPLC Graph" attachment (best-effort, non-blocking)
- **New backend endpoints**: `POST /hplc/analyses/{id}/chromatogram-image` (render preview) and `POST /hplc/analyses/{id}/chromatogram-to-senaite` (render + upload)

### Integration Service

- **Chromatogram render endpoint**: `POST /v1/chromatogram/render` — accepts time/signal arrays, returns professional chromatogram PNG with peak detection, DAD header, and watermark
- **Slack notification module**: New adapter, service, and API router (`/v1/slack`) for Slack Bot Token integration — ready to activate with `SLACK_BOT_TOKEN` env var

## v0.27.4 — 2026-03-30

### Sample Analysis Management

- **Manage Analyses panel**: New inline panel on Sample Details page lets lab staff add or remove analysis services from a sample before work begins
- **Add service**: Searchable picker lists all 87 active Senaite analysis services; already-attached services are filtered out
- **Remove service**: Trash button on each unassigned/registered analysis removes it via ZMI; locked analyses (verified, published) cannot be removed
- **Guard**: Button only appears on samples in `sample_received`, `sample_due`, or `sample_registered` state
- **Bug fix**: Removal correctly targets the Zope object id (e.g. `ID_AOD9604-1`) rather than the keyword, preventing silent failures when retracted analyses left behind a renamed duplicate

### Integration Service

- New `list_analysis_services`, `add_analysis_to_sample`, `remove_analysis_from_sample` methods on the Senaite adapter
- New `GET /analysis-services`, `POST /samples/{id}/analyses`, `DELETE /samples/{id}/analyses/{keyword}` endpoints in `desktop.py`

## v0.27.3 — 2026-03-27

### Sample Prep Workflow

- **Manual HPLC Complete**: Status no longer auto-set after analysis — user clicks "Mark HPLC Complete" button on the SENAITE results page
- **Curve Created status**: Standard preps auto-set to `curve_created` when calibration curve is created
- **Completed preps filter**: Sample Preps list hides `hplc_complete`, `completed`, and `curve_created` preps

### History Page

- **Production/Standards tabs**: Split completed preps into separate tabs
- **Flyout integration**: Clicking a history prep opens the same Process HPLC flyout
- **History mode**: Flyout loads chromatograms and peak data from stored analysis records instead of re-downloading from SharePoint
- **Removed legacy tabs**: HPLC Import and Sample Prep Wizard tabs removed
- **Removed Import Analysis**: Sidebar nav item removed

### Fixes

- **Standard file warnings**: `P-0136_Std_100_PeakData.csv` no longer triggers "wrong file in folder" warnings

---

## v0.27.2 — 2026-03-27

### Order Status — Kanban Enhancements

- **"Services" toggle**: Expand kanban cards to show individual analysis service names per column state
- **Analyte name rewriting**: "Analyte 1 (Purity)" displays as "BPC-157 (Purity)" using the same logic as Sample Details
- **Waiting Addon services**: Shows outstanding (incomplete) analyses — Endotoxin, Sterility, etc.
- **Tech display on cards**: Shows assigned analyst(s) on each kanban card (e.g. "Tech: Forrest")
- **Retracted analyses excluded**: No longer counted as "Pending" in state counts and progress bars
- **Published column**: Skips service expansion (not useful for completed items)

---

## v0.27.1 — 2026-03-27

### Order Status Page Improvements

- **New filter states**: Sample Due, Ready for Review, Published, Waiting Addon, Received — covers the full SENAITE sample lifecycle
- **Tooltips on filter buttons**: Hover to see what each state means in the SENAITE workflow
- **Count badges on filters**: Each filter button shows how many samples match that state
- **Progress column**: Replaced "Samples 0/7" with a progress bar showing verified analyses out of total
- **Left border state indicator**: Color-coded left border on each row shows the order's earliest (most behind) sample state
- **Dimmed completed orders**: Rows where all samples are verified/published fade to 45% opacity
- **Time since received**: Sample cards show color-coded processing time (white <24h, amber 24-48h, red >48h) with hover text explaining the goal
- **Sample Details page**: Same color-coded time-since-received display in the header
- **Kanban cards**: Same time and hover text on kanban board sample items

---

## v0.27.0 — 2026-03-27

### User Tracking & Audit Trail

- **Sample Preps**: Record `created_by` and `updated_by` (user ID + email) on every create/update
- **HPLC Analysis**: Record `processed_by` on every analysis run
- **Peptides**: Record `created_by` and `updated_by` on create/update
- **Calibration Curves**: Record `created_by` and `updated_by` on create/update/activate
- **Backfill**: Older records without `created_by` are automatically backfilled on first edit

### Instrument Selection

- Instrument selector now available for **all** sample preps (previously standard-only)
- Wizard resolves `instrument_id` → `instrument_name` on session create and update
- HPLC analysis calls now pass the sample prep's instrument ID to the analysis record
- Methods panel in wizard filters to the selected instrument

### UI Enhancements

- **Wizard info panel**: Shows lab tech (logged-in user) and instrument throughout all wizard steps
- **HPLC flyout**: Shows lab tech and instrument context at the top of the Process HPLC sheet
- **Sample Preps list**: Added "Created By" column
- **Calibration Curves**: Shows "Created By" and "Last Edited By" in curve detail view

### Fixes

- Fixed stale SENAITE result persisting when opening a different sample prep in the wizard
- Fixed `_cal_to_response` not including user tracking fields in list views

---

## v0.26.1 — 2026-03-20

### HPLC Audit Trail & Debug Persistence

- **Debug log persisted to DB** — `debug_log` JSON column on `hplc_analyses` captures the full processing context (sample prep, parse results, calibration selection, warnings) for every analysis run
- **Source file archival** — raw CSV contents + SHA256 checksums stored in `raw_data` for audit proof and offline reproduction
- **Debug panel warnings** — visible amber warnings for missing standard injections, unmatched analytes, missing chromatograms, missing vial data, identity fallbacks, and SharePoint errors
- **Warnings banner on flyout** — critical issues surfaced prominently above analysis results with action links
- **Add Alias modal** — unmatched analyte warnings have an "Add as alias" button that opens a modal with peptide dropdown to save the alias immediately
- **SharePoint folder links** — missing data warnings link directly to the SharePoint .rslt folder for investigation
- **`sha256Hex` utility** — browser-native Web Crypto SHA256 for file checksums (no dependencies)

### SENAITE Results Summary

- **Results summary card** — SENAITE submission page shows per-analyte purity, quantity, and identity at a glance before submitting
- **Blend purity calculation** — mass-weighted average of component purities: `Σ(qty × purity) / Σ(qty)`
- **Blend identity** — all analytes must conform for blend to conform
- **Peptide Total Quantity** — sum of all analyte quantities

### HPLC File Aliases

- **Aliases tab on peptide flyout** — new "File Aliases" tab alongside Instruments for managing alternate HPLC filename labels per peptide
- **Add/remove alias tags** — type an alias, press Enter, changes save immediately to DB
- **Live alias enrichment** — flyout loads current aliases from live peptide records, not stale `components_json` snapshots
- **`hplc_aliases` on PeptideUpdate** — backend accepts alias updates via PUT endpoint

### Fixes

- **Standard prep file detection** — `_is_standard_injection()` now distinguishes standard injection refs (`_Inj_1_std_BPC157_`) from standard prep concentration files (`_Std_1000_`) by checking if the part after `_std_` is numeric
- **DB reload tab stability** — saved results labels persist during background SharePoint load instead of flickering to filename labels
- **DB reload latest run only** — filters to most recent `run_group_id` instead of showing all historical runs as duplicate tabs
- **DB reload active analyte** — `setActiveAnalyte` called on DB load so blend tabs are interactive immediately
- **Warnings gated on fresh runs** — parse-dependent warnings (unmatched analytes, missing std injections) only show during fresh analysis, not when loading saved results from DB
- **Per-vial weight routing** — blend analysis uses correct vial weights from `vial_data` per component
- **SharePoint search LIMS-first** — `search_sample_folder` checks LIMS CSV folder before Peptides/Raw Data tree
- **Blend chromatogram filtering** — alias-aware trace matching for filenames like `_BPC_TB17-23.dx_DAD1A.CSV`
- **Chromatogram auto-fetch multi-concentration** — backfill stores all DAD1A files keyed by concentration, not just the first one

---

## v0.26.0 — 2026-03-19

### Standard Sample Preps & Calibration Curves

- **Standard sample prep toggle** — wizard Step 1 has a "Standard Sample" switch that reveals manufacturer, instrument, and concentration level fields; standard preps flow through the same wizard steps as production
- **Standard badge + filter** — sample preps list shows a visible "Standard" badge; filter dropdown supports standard vs production
- **Auto-create calibration curve from standard** — Process HPLC on a standard prep shows a curve preview with chart, data table, and regression; "Create Calibration Curve" button generates a fully-linked curve with provenance
- **Standard chromatogram on curves** — calibration curve expanded view shows the standard's chromatogram with per-concentration tabs (1, 10, 100, 250, 500, 1000 µg/mL) and an "All" overlay option

### HPLC Results Persistence

- **Full provenance on analysis results** — `hplc_analyses` now stores `calibration_curve_id`, `sample_prep_id`, `instrument_id`, `source_sharepoint_folder`, `chromatogram_data`, and `run_group_id`
- **Blend run grouping** — per-analyte analysis rows from the same Process HPLC session share a `run_group_id` UUID
- **DB-first flyout reload** — reopening Process HPLC loads saved results instantly from DB, then loads SharePoint data in the background for chromatogram + peak table detail
- **Re-run Analysis** — banner with button to clear saved results and re-scan SharePoint for a fresh analysis
- **`hplc_complete` status** — sample prep status auto-updates after successful analysis; teal badge in list

### Calibration Curve Backfill

- **Source Sample ID + Vendor fields** — edit form on calibration curves includes Source Sample ID and Vendor inputs
- **SharePoint chromatogram auto-fetch** — when a Source Sample ID is saved, backend auto-fetches DAD1A chromatogram files from SharePoint (LIMS CSV folder) and stores them on the curve
- **Multi-concentration storage** — chromatogram data stored keyed by concentration level for per-level viewing

### Chromatogram Overlay

- **Standard trace overlay** — Process HPLC flyout renders the active calibration curve's standard chromatogram as a dashed, semi-transparent reference trace behind the sample's solid trace
- **Per-trace styling** — `ChromatogramTrace` supports optional `style` field (dashed, opacity) for visual distinction
- **`extractStandardTrace` helper** — handles both old single-trace and new multi-concentration chromatogram formats; picks highest concentration for best visual reference

### Same-Method Identity Check

- **Standard injection detection** — parser detects `_std_` PeakData files in .rslt folders and extracts main peak RT per analyte
- **Same-method RT comparison** — identity check uses standard injection RT (same HPLC method) when available, falling back to calibration curve reference_rt
- **Reference source display** — identity card shows "Ref: Standard injection (P-0111)" or "Ref: Calibration curve" so techs know which reference was used
- **Alias-aware analyte matching** — `hplc_aliases` field on peptides enables matching chromatogram filename labels (e.g., "TB17-23") to peptide records (e.g., "TB500 (17-23 FRAGMENT)")

### Instrument FK Relationships

- **Proper `instrument_id` FK** on `CalibrationCurve`, `WizardSession`, and `hplc_analyses` — replaces raw string instrument fields
- **Dynamic instrument dropdowns** — CalibrationPanel edit form, wizard Step 1, and PeptideConfig flyout all load instruments from DB instead of hardcoded values
- **Backfill migration** — existing curves and sessions auto-populated with `instrument_id` from name matching at startup

### Fixes

- **Sample prep duplication** — wizard `setCurrentStep(0)` fixed to `setCurrentStep(1)`; `POST /sample-preps` is now idempotent (checks `wizard_session_id` before creating)
- **Calibration curve filter mismatch** — `CalibrationPanel` filter changed from exact string match to ID-based comparison; default `flyoutInstrument` changed from hardcoded `'1290'` to `'all'`
- **Per-vial weights in blend analysis** — flyout routes each blend component to the correct vial's dilution measurements from `vial_data`
- **DB reload race condition** — `dbCheckActiveRef` (synchronous ref) prevents SharePoint scan from firing before DB check completes
- **Blend chromatogram filtering** — alias-aware trace filtering matches filenames like `_BPC_TB17-23.dx_DAD1A.CSV` to the correct analyte tabs
- **SharePoint search** — `search_sample_folder` now checks LIMS CSV folder first (where HPLC machines dump raw data), then falls back to Peptides/Raw Data tree

### Backend

- Schema migrations for `instrument_id` on calibration_curves, wizard_sessions, hplc_analyses
- `GET /hplc/analyses/by-sample-prep/{id}` endpoint for flyout reload
- `_analysis_to_response()` helper eliminates response construction duplication
- PATCH calibration endpoint accepts `source_sample_id`, `vendor`; auto-fetches chromatogram from SharePoint
- Standard injection parser with `StandardInjection` dataclass and `StandardInjectionResponse` API model
- Identity calculation tracks `reference_source`, `reference_source_id`, `calibration_curve_rt` in trace

---

## v0.25.0 — 2026-03-12

### Multi-Vial Blend Prep Support

- **Multi-vial sample prep wizard** — blend peptides with `prep_vial_count > 1` generate per-vial Stock Prep and Dilution steps in the wizard
- **Per-vial target parameters** — each vial has its own declared weight, target concentration, and target volume stored in `vial_params` JSONB
- **Per-vial measurements** — stock prep and dilution measurements tracked per vial number
- **Per-vial calculations** — backend computes stock_conc, required_volumes, and actual_conc independently per vial via `vial_calculations`
- **Peptide config — Prep Vials section** — configure vial count and assign blend components to vials from the Peptide Config page
- **Wizard info panel** — new left-hand panel (30% width) showing SENAITE sample data, context-aware vial details, and method cards with all fields (instrument, SENAITE ID, size peptide, starting organic %, MCT temp, dissolution, notes)
- **Context-aware vial details** — info panel switches between "Vial 1 Details" / "Vial 2 Details" based on active wizard step, showing assigned analytes and per-vial targets
- **Blend method priority** — direct methods on the blend peptide take priority; component-level method matching is fallback only
- **Smarter SENAITE auto-detection** — multi-analyte SENAITE lookups search for an exact blend match before falling back to single peptide selection
- **Per-analyte declared quantities** — SENAITE card shows declared_quantity next to each analyte
- **Horizontal step navigation** — wizard steps moved from left sidebar to horizontal top bar for better use of screen space

### Fixes

- **Next Step button** — fixed permanent disable caused by chained display states in `deriveStepStates`; now checks session data directly for step prerequisites
- **Methods missing when editing** — `selectedPeptide` now set in the store when returning to Step 1 with an existing session
- **Editable session summary** — multi-vial sessions show per-vial declared weights and editable per-vial target fields when navigating back to Step 1

### Backend

- Added `prep_vial_count` column on peptides, `vial_number` on blend_components and wizard_measurements
- Added `vial_params` JSONB on wizard sessions, `vial_data` JSONB on sample preps
- Peptide update endpoint accepts `prep_vial_count` and component vial assignments
- Wizard session endpoints accept and return `vial_params` and `vial_calculations`
- `updateWizardSession` accepts `vial_params` for per-vial target edits

---

## v0.24.0 — 2026-03-08

### Order Status — Kanban Board View

- **Kanban view** — new view toggle (Table / Kanban) persisted to localStorage; Kanban shows four columns: Pending, Assigned, To Verify, Verified
- **Sample cards duplicate across columns** — a sample with both pending and to-verify analyses appears in both columns, each card showing the count for that specific state (e.g. "17 to verify")
- **Group by Order mode** — swimlane per order with header showing order ID, email, and processing time; samples distributed into columns within each swimlane
- **Flat mode** — columns of sample cards with order reference on each card
- **Card clarity improvements** — count shown as a labeled pill ("17 to verify") with column-color background; sample SENAITE state shown as "LIMS: Received" to distinguish from analysis state
- **Kanban sort** — when in Group by Order mode, sort by Order ID or Outstanding time (oldest first by default); click active sort to toggle direction
- **Analysis state filter hidden in Kanban** — switching to Kanban clears and hides the filter strip since columns already show all states
- **Order number links to Order Explorer** — clicking an order number in a Kanban card navigates to Order Explorer and auto-opens the flyout for that order

### Order Explorer

- **Hide test orders persisted** — checkbox state saved to localStorage

---

## v0.23.0 — 2026-03-08

### Order Status — Analysis State Filters & Persistent Filter State

- **Analysis state filter strip** — new button row above the Status Matrix: **Active** (clear all) | **Pending** | **Assigned** | **To Verify** | **Verified**; single-select, filters the Sample Details column within each order
- **Sample-level filtering** — when a filter is active, only sample cards matching that analysis state are shown within each order row; orders with no matching samples are hidden entirely
- **Text filters** — Order ID, Email, and Sample ID text inputs for quick lookup
- **Persistent filter state** — all filter settings (active state, text inputs, Hide Test Orders checkbox) are saved to `localStorage` and restored on next visit

---

## v0.22.0 — 2026-03-08

### Analysis Table — Identity (HPLC) Result Handling

- **Conforms/Does Not Conform display** — `Identity (HPLC)` analyses now render human-readable labels ("Conforms" / "Does Not Conform") instead of raw SENAITE values in both the active row and history rows
- **Identity dropdown in edit mode** — editing an `Identity (HPLC)` cell shows a dedicated two-option dropdown ("Conforms" / "Does Not Conform") instead of the generic result options selector; the conforming value is resolved from the analyte name map by slot number

### Senaite Lookup Caching

- **Sample details always fetches fresh** — `lookupSenaiteSample` now defaults to `no_cache=true`, bypassing the 15-min server-side cache for all callers except Order Status
- **Order Status page opts into cache** — `enqueueSenaiteLookup` explicitly passes `noCache=false` to avoid hammering Zope when polling many samples
- **Backend `no_cache` param** — `/wizard/senaite/lookup` accepts `?no_cache=true/false`; default is `true` (fresh fetch)

---

## v0.21.0 — 2026-03-06

### Blend Peptides

- **Blend peptide data model** — `is_blend` flag on peptides, `blend_components` junction table (many-to-many), component peptides linked with display order
- **Auto-derived analytes** — creating/editing a blend auto-generates analyte slots from each component peptide's primary analyte; manual analyte selection hidden for blends
- **Blend creation form** — "This is a blend" toggle in PeptideForm; multi-select component picker; shows auto-linked analyte info
- **Sidebar indicators** — blend peptides show a "Blend" badge in the peptide list

### Blend HPLC Processing

- **Per-component calibration curves** — HPLC flyout loads calibration curves for each component peptide independently
- **Label-to-component fuzzy matching** — parsed HPLC filename labels (BPC, GHK, TB500(17-23)) are matched to DB component abbreviations (BPC-157, GHK-CU, TB500 (17-23 FRAGMENT)) via 3-tier matching: exact → prefix → first-word prefix
- **Per-analyte analysis** — each component runs against its own calibration curve; analyte tabs show per-component results
- **Per-analyte chromatograms** — chromatogram traces filtered by active analyte label; blanks excluded

### Sample Prep Wizard — Blend Support

- **Blend info card in Step 1** — when a blend peptide is selected, shows component badges and blend indicator
- **Component calibration validation** — wizard session creation checks component peptides for active calibration curves (blends don't have their own)
- **Blend metadata on sample preps** — `is_blend` and `components_json` columns stored on sample_preps for downstream HPLC processing

### Debug Console

- **Terminal overlay in HPLC flyout** — terminal icon in the header opens a dark terminal-style overlay (matching ScanConsole aesthetic) with full diagnostic readout
- **Per-analyte diagnostics** — shows SharePoint files, parsed injections with peak-level detail (RT, area, area%, height, main peak markers), calibration curve info, weights, analysis results, and calculation trace
- **Color-coded output** — errors in red, warnings in amber, success in emerald; error messages in calculation trace auto-detected and highlighted
- **Keyboard dismiss** — Escape key or X button closes the overlay

### Bug Fixes

- **Solvent front false positive** — peak parser no longer marks the only peak as solvent front; fixes early-eluting peptides (e.g., GHK-Cu at RT 1.2) returning null purity/quantity
- **Wizard session creation for blends** — fixed "No active calibration curve found" error by checking component peptides instead of the blend itself

---

## v0.20.0 — 2026-03-05

### Per-User Senaite Authentication

- **Senaite credentials on Profile page** — users can store their Senaite password so write operations (field updates, result submissions, workflow transitions, COA publishing) are attributed to their own Senaite account instead of the admin user
- **Encrypted storage** — Senaite passwords are encrypted at rest using Fernet symmetric encryption keyed off `JWT_SECRET`; each environment has its own encryption key
- **Validate-before-save** — the backend authenticates against Senaite before storing credentials; wrong passwords are rejected immediately
- **Admin fallback** — if a user has no stored credentials (or decryption fails), write operations transparently fall back to the admin Senaite account
- **8 write operations updated** — `generate_sample_coa`, `publish_sample_coa`, `upload_senaite_attachment`, `update_senaite_sample_fields`, `set_analysis_result`, `set_analysis_method_instrument`, `transition_analysis`, `receive_senaite_sample`
- **Lightweight migration system** — `database.py` now runs `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` on startup before `create_all()`, solving the SQLAlchemy limitation where `create_all()` doesn't add columns to existing tables

### Profile Page

- **New Account → Profile page** — replaces the standalone Change Password page; consolidates user-specific settings in one place
- **Change Password section** — same functionality as before, now in a card layout
- **Senaite Integration section** — password input with verify/save flow, "Credentials configured" status with Remove/Update buttons

### Navigation Restructure

- **Analysis section** — renamed from "SENAITE"; now includes Samples, Receive Sample, and Event Log
- **LIMS section** (new) — Instruments, Methods, Peptides, and Analysis Services moved here from HPLC Analysis for better logical grouping
- **HPLC Automation** — renamed from "HPLC Analysis"; now focused on workflow: Overview, New Analysis, Import Analysis, History, Sample Preps

### Calibration Improvements

- **Import via SharePoint folder browser** — new "Browse Folder" mode in the peptide resync dialog; navigate SharePoint directories to pick a folder containing calibration CSVs
- **Manual entry mode** — enter calibration data points (concentration, area, RT) directly without a file
- **Notes field on calibration curves** — editable notes in the calibration edit form; displayed in the read-only view

### Blend Sample Prep Support

- **Per-analyte analysis in HPLC flyout** — blend peptides (e.g., "KPV + BPC-157") show analyte tabs; each analyte runs against its own calibration curve
- **Aggregated Senaite auto-fill** — `SenaiteResultsView` merges results from all analyte runs; per-analyte matches (e.g., "KPV Purity") are prioritized over generic matches ("Peptide Purity")

### Order Explorer

- **Slideout detail panel** — order details now open in a full-height sidebar panel with backdrop blur instead of an inline expansion
- **Order Status page** — new page for tracking order fulfillment status

### Backend

- **Senaite concurrency limiter** — frontend caps in-flight Senaite requests to 3 concurrent to avoid overwhelming the server
- **CalibrationDataInput** expanded — now accepts `rts`, `analyte_id`, `instrument`, and `notes` fields
- **`senaite_configured` flag** on user responses — frontend knows whether a user has stored Senaite credentials

---

## v0.19.0 — 2026-03-05

### HPLC Flyout Redesign

- **Single-page scrollable layout** — replaced multi-step wizard with a two-column flyout (1360px wide); left column shows results + data, right column shows sticky Calculation Trace
- **Auto-run analysis** — analysis runs automatically when data file + calibration are loaded; removed manual "Run Analysis" button
- **Consolidated chromatogram** — single chromatogram with peak table directly below; removed duplicate chart
- **`hideTrace` prop on AnalysisResults** — calculation trace can be hidden from the results card when rendered externally in the right column

### Senaite Results Submission

- **New `SenaiteResultsView` component** — second view in the HPLC flyout for submitting computed results to Senaite LIMS
- **"Submit Results" button** — navigates from analysis view to Senaite submission step
- **Sample ID selector** — load any Senaite sample by ID (needed for testing where local dev samples differ from SharePoint data files)
- **Auto-fill from HPLC** — matches computed purity, quantity, and identity values to Senaite analysis rows by title keyword; supports generic ("Peptide Purity (HPLC)", "Peptide Total Quantity") and per-analyte ("KPV Purity", "BPC-157 - Identity (HPLC)") naming conventions
- **One-click fill** — "Fill N results" button writes all matched values to Senaite via `setAnalysisResult` API with optimistic local updates and toast feedback

### Peptide & Calibration Management

- Enhanced `PeptideConfig` and `PeptideForm` with instrument tabs and expanded configuration options
- Improved `CalibrationPanel` with additional calibration curve management features
- Updated `MethodPanel` and `MethodsPage` with refined method management UI

### Backend

- Expanded HPLC backend endpoints and models
- Added SharePoint integration helpers

### Other

- New `CreateAnalysis` and `AnalysisServicesPage` components
- `DataPipelinePane` additions in preferences
- Sidebar and store updates for new navigation flows
- Wizard step improvements

---

## v0.18.0 — 2026-03-03

### Added

- **HPLC Scan on Sample Preps page** — new "Scan HPLC" button scans the `Analytical/LIMS CSVs and Endotoxin` SharePoint folder for peak data CSV files matching sample prep IDs; shows real-time progress in a console-style overlay that stays open until manually closed
  - Matching folders display a green "Process HPLC" button on the prep row
  - `GET /sample-preps/scan-hplc` SSE endpoint streams log lines, progress, and match events to the frontend
- **HPLC Flyout (`SamplePrepHplcFlyout`)** — opens when "Process HPLC" is clicked; three-step flow:
  - **Step 1 — Preview**: downloads peak + chromatogram CSVs from SharePoint, shows purity banner, chromatogram chart (above peak table), and full peak data table
  - **Step 2 — Configure**: displays sample prep weights (pre-filled from saved wizard measurements) and calibration curve selection
  - **Step 3 — Results**: runs analysis, shows full `AnalysisResults` with calculation trace
- **Self-healing chromatogram discovery** — flyout now detects `dx_DAD1A` chromatogram files even from stale scan results by browsing the SharePoint folder by item ID on the fly (`GET /sharepoint/folder-by-id/{id}/chrom-files`); no re-scan required
- **HPLC Methods** — new `HplcMethod` model and full CRUD API (`GET/POST/PATCH/DELETE /hplc/methods`); methods now link to an `Instrument` FK; peptides use a many-to-many `peptide_methods` junction table
- **Instruments** — `Instrument` model synced from SENAITE; new `Instruments` page in sidebar with `GET /instruments` and `POST /instruments/sync` endpoints; `InstrumentBrief` embedded in method responses
- **Calculation Trace reordering** — in analysis results, cards now stack vertically: Dilution & Stock Prep → Sample on Calibration Curve → Purity per Injection → Identity

### Fixed

- **New Analysis wizard step 2 "Next" button** — was permanently disabled because `canAdvance()` required `stock_conc_ug_ml` to be non-null (backend calculation dependent on all Step 1 fields being set); now unlocks as soon as both stock vial measurements are recorded regardless of calculation availability
- **New Analysis wizard step 3 "Next" button** — same fix applied: unlocks when all three dilution measurements are recorded
- **Sample prep weights showing "—" in flyout** — `list_sample_preps` SQL query was only selecting a subset of columns and omitting all five vial weight fields; expanded to `SELECT *` equivalent
- **Chromatogram file detection** — backend scan used `".dx_" in name` (literal period) which never matched actual filenames like `P-0248_Inj_1.dx_DAD1A.CSV`; fixed to `"dx_dad1a" in name.lower()` matching the same pattern used by the Import Analysis page
- **SENAITE analyte name fuzzy-matched to wrong peptide** — `_fuzzy_match_peptide` used a simple substring match; "Semaglutide" matched "Cagrilinitide + Semaglutide" because the blend name contains the substring; fixed with a 3-pass priority matcher: (1) exact normalized match, (2) substring against non-blend names only (skipping `+`), (3) abbreviation match
- **Diagnostic endpoint** — added `GET /wizard/senaite/raw-fields/{sample_id}` to expose raw SENAITE API field values for debugging analyte name mismatches

---

## v0.17.0 — 2026-03-03

### Added

- **Sample Preps** — new section in HPLC Analysis for saving and managing HPLC sample preparation records
  - Accessible from the left sidebar ("Sample Preps" under HPLC Analysis) and the HPLC Overview card
  - Sample prep records are persisted to the Integration-Services PostgreSQL database in a new `sample_preps` table
  - Sample IDs follow the `SP-YYYYMMDD-NNNN` format consistent with the rest of the integration DB
  - All wizard data is captured flat: declared weight, target params, all balance readings, and all derived concentrations/volumes
  - **Inline status selector** on each row — change status without opening the record; auto-saves to backend on change
  - Four statuses: 🔵 Awaiting HPLC · 🟢 Completed · 🟡 On Hold · 🟣 Review
  - **Click any row** to be taken back into the HPLC wizard at Step 3 (Dilution) pre-loaded with that session's data for review or re-weighing
  - Search bar filters by sample ID, SENAITE ID, or peptide
  - "New Prep" button navigates directly to the wizard
  - New Postgres-backed CRUD helpers in `integration_db.py`: `ensure_sample_preps_table`, `create_sample_prep`, `list_sample_preps`, `get_sample_prep`, `update_sample_prep`
  - New API endpoints: `POST /sample-preps`, `GET /sample-preps`, `GET /sample-preps/{id}`, `PATCH /sample-preps/{id}`
- **HPLC Wizard refinements**
  - Step 1 renamed to **"Peptide Vial Weight"**; declared weight input relabelled to "Sample Vial + cap + peptide (mg)"
  - Step 2 "Add Diluent" description updated to "Add 2000mL (enough to dissolve). Diluent volume will be calculated after vial weights are recorded."
  - Step 3.1 (first Dilution sub-step) renamed to **"Empty Autosample Vial + cap Weight"** with updated description and input label
  - Steps 4 (Results) and 5 (Summary) hidden from the wizard sidebar — visible step count is now 1–3
  - Final step's "Next Step" button replaced with **"Save Sample Prep"** — calls `POST /sample-preps` and navigates to the Sample Preps list on success, with spinner and error handling

### Infrastructure

- `ensure_sample_preps_table()` auto-migrates the new table on first API call — no migration script required

---

## v0.16.2 — 2026-03-02

### Added

- **Per-column search on SENAITE Samples** — replaced the general search bar with inline "Search…" inputs under Sample ID, Order #, and Verification Code column headers
- **Postgres-backed search for Order # and Verification Code** — SENAITE has no catalog indexes for these fields, so searches query the integration service's PostgreSQL database (ILIKE) for matching sample IDs, then fetch full sample data from SENAITE via `getId`; this scales to thousands of samples without bulk loading
- **`search_field` parameter on `/senaite/samples`** — backend accepts `search_field=verification_code` or `search_field=order_number` to route searches through Postgres; default (no field) uses SENAITE's `getId` catalog for sample ID lookup
- **`search_sample_ids_by_verification_code()`** and **`search_sample_ids_by_order_number()`** in `integration_db.py` — ILIKE queries against `ingestions`, `coa_generations`, and `order_submissions` tables

### Fixed

- **Order # search finds WP-prefixed numbers** — searches both `order_submissions.order_number` (bare "3066") and `ingestions.order_ref` (prefixed "WP-3066") so either format works

---

## v0.16.1 — 2026-03-02

### Fixed

- **SENAITE sample search finds all samples** — searching for older sample IDs like P-0177 now works; previously, search fetched the 500 most recent samples and filtered client-side, so anything older was invisible
- **Search moved to server-side** — search queries are now sent to the backend API instead of filtering a local cache; the backend uses SENAITE's `getId` catalog index for exact sample ID matches and a broad fetch with server-side filtering for order numbers, client names, and verification codes
- **SENAITE catalog quirks documented** — `SearchableText` tokenizes on hyphens (useless for sample IDs), `getClientOrderNumber` index returns all samples regardless of value, `getId` wildcards are not supported; only exact `getId` match is reliable

---

## v0.16.0 — 2026-02-26

### Added

- **Editable Method & Instrument in Analyses table** — pencil-to-edit UI on each analysis row for Method and Instrument fields; dropdowns are populated per-analysis from SENAITE's AnalysisService configuration so only the allowed options for that analysis type are shown
- **`POST /wizard/senaite/analyses/{uid}/method-instrument`** backend endpoint — saves Method and Instrument selections directly to SENAITE
- **WooCommerce order flyout on Sample Details** — "View Order Details" button opens an inline panel with the linked WooCommerce order (customer, line items, status, order notes) without leaving the page
- **SENAITE Samples search bar** — filters the samples list in real time by sample ID, client, or verification code
- **Samples pagination** — next/previous page controls with "X–Y of Z" count when results exceed one page
- **Hide test samples toggle** — checkbox on the Samples dashboard to suppress the internal test client from the list

### Changed

- **Samples default sort** changed from Date Received to Date Created (descending)

### Fixed

- **nginx upload limit** raised to 50 MB (`client_max_body_size 50M`) to support HPLC CSV and chromatogram uploads
- **Docker local WP routing** — added `accumarklabs.local` host alias to backend container so DevKinsta-hosted WooCommerce is reachable inside Docker
- **WordPress URL** corrected in `.env.docker` to local dev domain

---

## v0.15.0 — 2026-02-24

### Added

- **SENAITE promoted to top-level navigation** — SENAITE is now its own section in the sidebar (previously nested under Dashboard) with "Samples" and "Event Log" sub-items
- **Event Log page** — new table showing all sample workflow status transitions (receive, submit, verify, publish, retract, cancel, reinstate) fetched from the integration service's `sample_status_events` table
  - Color-coded transition badges and status badges per row
  - WP notification status (check/X icon) and WP status text columns
  - Clickable Sample ID links navigate directly to Sample Details
  - Sample ID filter with search input in card header and per-row filter icon toggle
  - Refresh button, loading spinner, empty states, and filtered-results empty state
- **`GET /explorer/sample-events`** backend proxy — forwards to integration service for cross-order event retrieval
- **`getAllSampleEvents()` API function** — frontend fetch wrapper for the new endpoint
- **Shared SENAITE utilities** — extracted `StateBadge`, `STATE_LABELS`, and `formatDate` into `senaite-utils.tsx` for reuse across SenaiteDashboard and SampleEventLog

### Changed

- **SENAITE components reorganized** — moved `SenaiteDashboard.tsx`, `SampleDetails.tsx`, and `EditableField.tsx` from `components/dashboard/` to `components/senaite/` for better cohesion
- **Navigation types updated** — `ActiveSection` now includes `'senaite'`; new `SenaiteSubSection` type; `navigateToSample()` routes to `senaite/sample-details` instead of `dashboard/sample-details`
- **Hash navigation** — `'senaite'` added to `VALID_SECTIONS`; deep links work at `#senaite/samples`, `#senaite/event-log`, and `#senaite/sample-details?id=XX`

## v0.14.0 — 2026-02-24

### Added

- **Inline editing for Sample Details** — click any editable field value to edit it in-place with save/cancel controls
  - New `EditableField` and `EditableDataRow` components with optimistic updates, loading spinners, and toast notifications
  - Editable fields: Order #, Client Sample ID, Client Lot, Date Sampled, Declared Qty, analyte peptide names, analyte declared quantities, and all COA branding fields (company name, website, email, address, verification code, logo URL, chromatograph BG URL)
  - Keyboard support: Enter to save, Escape to cancel, focus management on edit mode entry
  - Custom `onSave` prop allows reuse with non-SENAITE backends (used for additional COA configs)
- **Additional COAs section** in Sample Details — displays additional branded COA configurations from the Integration Service
  - Collapsible per-COA cards showing company name, status badge, and branding details
  - Inline editing of all additional COA fields (company name, website, email, address, logo URL, chromatograph BG URL)
  - Image thumbnails for logo and chromatograph background alongside text fields
  - `PATCH /explorer/additional-coas/{config_id}` backend proxy for updating additional COA branding
- **SENAITE field update endpoint** — `POST /wizard/senaite/samples/{uid}/update` proxies field writes to SENAITE
  - JSON-first strategy with form-encoded fallback to handle both extension fields and isDecimal-type fields
- **URL left-truncation** — `truncateStart` prop on editable fields shows the filename end of long URLs instead of the domain

### Fixed

- **Extension field saves now persist** — Logo URL and Chromatograph BG URL writes previously returned false success (SENAITE silently ignored form-encoded extension fields). Fixed with JSON-first approach that falls back to form-encoded on 400 errors.

## v0.13.0 — 2026-02-23

### Added

- **Sample Details page redesign** — complete UI overhaul of the SENAITE sample detail view
  - Two-column grid layout: sample info & order details on the left, analytes & COA info on the right
  - Analysis profile theming with color-coded chips (Peptide/violet, Endotoxin/teal, Sterility-PCR/rose)
  - Row-level status tinting in the analyses table (colored left border + subtle background per state)
  - New table columns: Retested indicator and Result Captured date
  - Integrated progress bar showing verified/pending analysis completion percentage
  - Collapsible sections with proper accessibility (`aria-expanded`, `aria-controls`)
  - Remarks rendered as sanitized HTML via DOMPurify (supports links, bold, italic)
- **Deep-linkable sample details** — hash navigation now supports query parameters (`#dashboard/sample-details?id=PB-0056`) for direct links to specific samples
- **Richer SENAITE analysis data** — backend returns `sort_key`, `captured` date, `retested` flag, and resolves selection-type results through SENAITE's ResultOptions mapping

### Fixed

- **SENAITE link follows active environment** — "Open in SENAITE" link now dynamically resolves based on the active API environment profile (local Docker vs production) instead of being fixed at build time
- **Docker env file separation** — `.env.docker` now targets local testing (SENAITE at localhost:8080); production builds use `--build-arg ENV_FILE=.env.docker.prod`
- **Sample ID normalization** — backend uppercases and trims sample IDs before SENAITE lookup

### Infrastructure

- Dockerfile accepts `ENV_FILE` build arg for switching between local and production env files
- docker-compose.yml passes `ENV_FILE` arg (defaults to `.env.docker`)

## v0.12.0 — 2026-02-21

### Added

- **Receive Sample wizard** — new 2-step intake workflow (Samples → Sample Details) for receiving samples from SENAITE
  - Step 1: Browse due samples with sortable table, search, and selection
  - Step 2: Dense single-card layout showing all SENAITE sample details, analytes, and collapsible COA information
  - **Photo capture** with live camera preview, guide overlay, auto-enhance (levels, contrast, white balance), and device selection
  - **Check-In to SENAITE** — uploads sample image, adds operator remarks, and transitions sample to "received" state in one click
  - "Check In Another Sample" button after successful receive to quickly process the next sample
- **`POST /wizard/senaite/receive-sample`** backend endpoint — performs image upload, remarks update, and workflow transition with CSRF handling and post-transition verification
- **SENAITE Dashboard** — embedded SENAITE view accessible from AccuMark Tools sidebar
- **Software Updates** section in Preferences — check for updates, download, and relaunch from within the app
- **Sidebar nav item** for Intake section with Receive Sample entry
- **Hash-based navigation** utility for SENAITE dashboard routing

### Changed

- **Docker Compose** — backend port now exposed directly (`ports` instead of `expose`) for easier local development
- **Tauri window lifecycle** — main window close now exits the full process (prevents hidden quick-pane window from keeping app alive)

### Fixed

- **SENAITE UID lookup** — backend now uses uppercase `UID` query parameter (SENAITE silently ignores lowercase `uid`, returning wrong sample)
- **SENAITE attachment upload** — `Analysis` form field set to `""` instead of literal "Attach to Sample" text (which caused 500 APIError)
- **CSRF token freshness** — always re-fetches CSRF token before workflow transition to prevent stale-token failures
- **Workflow state guard** — skip transition for samples already past `sample_due` state instead of failing

## v0.11.0 — 2026-02-19

## v0.10.0 — 2026-02-13

### Added

- **In Progress tab** in Order Explorer — shows samples awaiting COA publication with sample name, identity, lot code, SENAITE ID, and delivery/COA status
- **COA Explorer** — new standalone view for browsing COA generations across all orders, accessible from the sidebar
- **`sample_results` field** now returned from backend explorer orders endpoint, fixing the always-empty "Sample IDs" column in the orders table
- **`navigateToOrderExplorer()`** store action for cross-section navigation to Order Explorer
- **Integration Service network** added to Docker Compose for backend-to-Integration Service connectivity
- **`INTEGRATION_SERVICE_URL`** env var for proxying explorer requests
- **Per-peptide resync button** in Peptides list — re-imports a single peptide's calibration files from SharePoint without running a full import
- **`GET /hplc/peptides/{id}/resync/stream`** backend SSE endpoint for single-peptide resync

### Changed

- **Reference RT** now always updates from the active curve's retention times when switching curves via Set Active, full import, or single-peptide resync

- **Ingestions tab renamed** to "COAs Published" across all UI text (tab, loading, error, and empty states)
- **Order Explorer subtitle** updated from "Browse orders and ingestions" to "Browse orders and COAs"
- **AccuMark Tools** section refactored to route between Order Explorer and COA Explorer sub-sections

### Fixed

- **Sample IDs column** in orders table now shows SENAITE IDs (was always empty because `sample_results` wasn't queried from the database)
- **Set Active button** in Calibration Panel was silently failing due to wrong auth token localStorage key

## v0.9.0 — 2026-02-11

Calibration accuracy fixes, SharePoint reliability, analysis UX.

## v0.8.0 — 2026-02-05

Dashboard, Peptide Config UI overhaul, SharePoint improvements.

## v0.7.0

Docker deployment + production hosting.

## v0.6.0

JWT user authentication system.

## v0.5.0

HPLC peptide analysis pipeline.
