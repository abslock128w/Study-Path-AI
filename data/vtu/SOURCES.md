# VTU B.E./B.Tech subject catalogue: sources, rules and gaps

Built 2026-12-08 from documents downloaded from vtu.ac.in. Schemes covered (`scheme` column): **2022** (primary),
**2025** (newest), **2021**, **2018**. The 2017, 2015 and 2014/2010 schemes were not processed (see Gaps). Every row in `subjects.csv` was read from an official VTU
scheme-of-teaching-and-examination PDF (confidence `official`); no secondary (college-mirror) source was used.
Nothing was filled from memory: a branch/semester that could not be read from an official PDF is listed under Gaps.

## Which scheme applies (as of December 2026)

* VTU index page: https://vtu.ac.in/b-e-scheme-syllabus/ (accessed 2026-12-08) lists, for B.E./B.Tech:
  "UG Engineering Scheme and Syllabus 2025 (1st & 2nd semesters)", "UG 3rd to 8th semesters Scheme and Syllabus (2025)",
  "UG Scheme and Syllabus (I&II semesters) (2022 Scheme)", "UG Scheme and Syllabus 3rd to 8th Semester (2022 Scheme)",
  plus the older 2021, 2018, 2017, 2015 and 2014/2010 schemes.
* VTU notification 1861 dated 24.07.2025 (https://vtu.ac.in/wp-content/uploads/2025/07/1861-24.07.2025-2025-Scheme-Notification-1.pdf)
  says VTU is "revising the Scheme of Teaching and Examination for undergraduate engineering programmes from the academic
  year 2025-26 onwards" with a common I/II-semester scheme (Physics and Chemistry cycles).
* So in Dec 2026: students admitted 2025-26 and 2026-27 (now in sem 3 and sem 1) follow the **2025 scheme** (codes like
  `1BMATS101`, `1BCS302`); students admitted 2022-23 to 2024-25 (now in sem 5 and 7, plus backlog students) follow the
  **2022 scheme** (codes like `BMATS101`, `BCS301`, `BCS602`). The 2022 scheme is the primary deliverable here.
* Programmes notified to follow another programme's 2022 scheme (rows copied, source = the scheme they follow):
  CST (B.E. Computer Science & Technology) = CSE, circular 479 dated 25.04.2025 (https://vtu.ac.in/pdf/2022_3to8/cst.pdf);
  CYS (B.E. Cyber Security) = CSE (Cyber Security), circular 4380 dated 21.11.2024 (https://vtu.ac.in/pdf/2022_3to8/CIRCcybersch.pdf);
  TCE (B.E. Telecommunication Engineering) = Electronics & Telecommunication Engg, notification 6450 dated 25.03.2025
  (https://vtu.ac.in/pdf/2022_3to8/telech6450.pdf). These three circulars are scanned images and were read visually.

## Pass rules, 2022 scheme (confirmed)

Source: *Visvesvaraya Technological University (Award of Bachelor of Engineering/Technology Degree) Regulations, 2022*,
https://vtu.ac.in/wp-content/uploads/2023/05/Regulations-Clr-BE-BTECH-2022-611-02052023.pdf (accessed 2026-12-08), clause 22OB 6.3
"Passing Standards" (p. 32) and 22OB 4.2(5)-(7), 4.3(3),(8):

* CIE: "The maximum weightage of CIE mark shall be 50. To appear for the SEE, the minimum CIE marks to be secured in each of
  the courses shall be 40 % of the maximum marks of CIE" -> **CIE >= 20/50**; below that the student may not sit the SEE
  (grade DX, must re-register). When a lab is part of a theory course (IPCC), 40 % of the lab CIE is also required.
* SEE: "The maximum weightage of SEE marks shall be 50 and marks to be secured for passing shall be 35 % of the maximum marks
  of SEE" -> **SEE >= 17.5/50**, i.e. 35/100 in the 100-mark paper, which is scaled down to 50 (22OB 4.3(3)).
  The regulation does not round this to 18; 18/50 is only what a whole-mark scaled score must reach.
* Course: "the sum of the CIE and SEE should be 40% of the maximum marks" -> **CIE + SEE >= 40/100** (grade P or better).
* Non-credit mandatory courses (NSS/PE/Yoga/IKS, `credits` 0, `type` audit) are passed with grade PP on CIE alone.
* Amendments checked: notification 3811 of 03.11.2023 (https://vtu.ac.in/wp-content/uploads/2023/11/Reg-amendments-Scheme-2022.pdf,
  scanned, read visually) changes attendance/make-up examination clauses only; it does not change the pass marks above.
* So your assumption (CIE >= 20, SEE >= 18 of 50, total >= 40) is right except that the SEE threshold is stated as 35 % (17.5/50,
  35/100 raw).

## Pass rules, 2025 scheme

Source: *VTU Regulations Governing the UG Programmes B.E. and B.Tech. - 2025*, https://vtu.ac.in/wp-content/uploads/2026/07/1575.pdf
(scanned; read visually, printed pp. 19 and 21), clauses 25OB11.1 and 25OB12.0:
* CIE: "students shall secure a minimum of 40 % of the total prescribed CIE marks ... In courses with 50 marks for CIE ... 20
  marks" (100-mark CIE: 40). IPCC: CIE is 25 theory + 25 lab and 40 % (10/25) is needed in **each** component.
* SEE: "a minimum of 35 % of the prescribed maximum marks of the SEE ... if the maximum marks prescribed for the SEE are 100, 50,
  or 200, the minimum marks ... shall be 35, 18, and 70" -> **SEE >= 18/50**.
* Course: "combined total of CIE and SEE marks is not less than ... 40 out of 100 marks, or 80 out of 200".
* Non-credit mandatory courses (credits `PP` in the scheme; recorded as credits 0, type audit) need 40 % of CIE for PP.
* Marks split in the 2025 schemes: 50 CIE + 50 SEE (100-mark CIE-only courses have empty see_max).

## Pass rules, 2021 scheme

Source: *Regulations Governing the Degree of Bachelor of Engineering/Technology (B.E./B.Tech.) under OBE and CBCS, effective
2021-22*, https://vtu.ac.in/pdf/regulations2021/finalreg2021.pdf (scanned; read visually), 21OB9.9 (printed p. 24) and
21OB10.1 (printed p. 27):
* CIE max 50; "To appear for the SEE, the minimum CIE marks to be secured in all the courses shall be 40 % of the maximum marks"
  (20/50). CIE-only courses (internships, technical seminar, mini-project; max 100): 40 %.
* SEE max 50 (100-mark paper scaled down): "minimum SEE marks to be secured shall be 35 % of the maximum marks i.e., 18 marks";
  Research/Industry internship and major project: SEE 100, minimum 35.
* Course: "The sum total of CIE and SEE marks must be 40% of the maximum marks prescribed for a course".

## Pass rules, 2018 scheme (marks split 40 CIE + 60 SEE)

Source: *Regulations Governing the Degree of B.E./B.Tech. under OBE and CBCS, effective 2018-19*,
https://vtu.ac.in/wp-content/uploads/2019/12/becbcs2018-19.pdf (scanned; read visually), 18OB8.1 and 18OB8.9:
* CIE max 40 for theory: "to appear for the SEE, the minimum CIE marks to be secured shall be 40 % of the maximum marks i.e.,
  16 marks"; practical / mini-project / internship / project phase 2: 50 % i.e. 20 of 40; Kannada (CIE-only, max 100): 40;
  project phase 1 and technical seminar (CIE 100): 50.
* SEE: 100-mark paper scaled to 60. "For a pass in a theory Course/Drawing, students shall secure a minimum 35 % of the maximum
  marks prescribed for the University examination and in total 40 % of the Course maximum marks" (SEE >= 21/60, total >= 40/100).
  Practical / mini-project / internship / technical seminar / project: "a minimum of 40 % of the Course maximum marks prescribed
  for the University examination (SEE)".

## How rows were built

* Parser: `pdfplumber` table extraction of each official scheme PDF, then a per-branch assembly (scratch scripts; not part of
  the repo). Columns read from the scheme table: code, title, L-T-P, CIE marks, SEE marks, credits. `see_max` is empty where
  the scheme prints `--`/blank (no SEE: mini project, project phase I, NSS/PE/Yoga, IKS, Social Connect).
* `type`: IPCC/IC -> integrated; PCCL or a "Lab" title or 0-0-P hours -> lab; PROJ -> project; INT -> internship;
  0-credit mandatory courses -> audit; otherwise theory.
* Electives: each option the scheme lists under a placeholder (`BCS515x`, `BXX613x`, `BCS358x`, ESC `BCS306x` ...) is a row with
  `elective=1` and the placeholder's credits/marks. Where the scheme gives no option titles (sem 8 online PEC/OEC "BOS will
  publish courses based on the availability"), the placeholder itself is kept as one row (code as printed, e.g. `BCS801x`).
* **Open electives**: every 2022 branch scheme says "Students ... are not entitled to the open electives offered by their
  parent Department". The OEC list printed in a branch's scheme is therefore what that department offers to *others*, not what
  its own students can take, so for OEC slots only the placeholder row (e.g. `BXX654x Open Elective Course`) is recorded.
* NSS / Physical Education / Yoga (one to be chosen) are recorded as three `audit` rows with `elective=1`.
* First year (sem 1-2, 2022): the four stream schemes (CSE, EEE, ME, Civil streams; Physics group and Chemistry group) were
  merged per stream: both the physics-group course (e.g. `BPHYS102`) and the chemistry-group course (e.g. `BCHES102`) appear
  in sem 1, and their `2xx` counterparts in sem 2, because a student takes one in sem 1 and the other in sem 2. Choice
  baskets (ESC `BESCK104A-E`, ETC `BETCK105A-J`, PLC `BPLCK105A-D`, Samskrutika/Balake Kannada) are `elective=1`; the
  ESC course of the student's own discipline is excluded as the scheme instructs (CSE stream: no 104E; Civil: no 104A;
  ME: no 104D; EEE branch: no 104B; ECE/ETE/BME/Medical Electronics: no 104C). EEE branch takes `BEEE103/203`, the other
  EEE-stream branches `BBEE103/203`, as the EEE-stream scheme notes say.
* Code alternatives printed as `BAE303/BAS303` were resolved to the code of the branch's own prefix.
* Branch codes are our own stable identifiers (CSE, ISE, AIML, AIDS, CSDS, CSAIML, ... see branches.csv); the stream column is
  the first-year stream from VTU's "Stream-Wise UG programs" list
  (https://vtu.ac.in/wp-content/uploads/2023/05/Stream-Wise-UG-programs-and-Code-1.pdf).

* 2021 and 2018 first years are common to all programmes (physics group / chemistry group, no streams), so `stream` is
  empty for those schemes in branches.csv. 2025 interdisciplinary programmes (AGE, AR, MT, RA, RAI, SAT) and CIE also have an
  empty stream.
* Spot check: 17 random rows (all four schemes) were re-checked against freshly downloaded copies of their source PDFs; all
  codes, titles, credits and marks matched. Two formatting problems found by the check were fixed everywhere: a `[0-0-2-0]`
  hours suffix left in a title, and 2018 Kannada course titles (now taken from each branch PDF instead of one fixed title).

## Known oddities in the official PDFs (kept as printed or resolved as noted)

* Several PDFs contain two overlapping text layers (a revision printed over the old text). Where a code cell held two
  overlapping codes, the branch-prefixed one was used (e.g. ME `BMEL305` vs `BME305` -> `BMEL305`; AIDS `BAD402`, AIML/CSAI/
  CSAIML `BAI402`; Biology in AIDS/AIML/CCE/COMPE -> `BBOC407` "Biology for Computer Engineers"). Where two overlapping
  *titles* could not be separated, the row was left out (listed in gaps).
* Sem 8 in the ME, AU, MRE, MT, RA, IPE, ST, MSM, TX PDFs shows both `xx801x/802x/803` and overlaid `xx811x/852x/883`
  codes; the 2026 scheme template (https://vtu.ac.in/wp-content/uploads/2026/11/00.-SchemeA-B-2022-3-8-sem-V6-Final11.03.2026.pdf)
  uses `Bxx811x/Bxx812x/Bxx883x`. We recorded the `80x` codes (as in all other branch PDFs) and only the three sem-8
  placeholder rows for these branches; the codes on a 2026 marks card may be the 81x/88x ones.
* Some sem-8 rows are printed with template codes `Bxx801x`/`Bxx804` (MIN, ECE revised sheets) and the marine/silk sem-8
  rows with `BEE...` codes; recorded exactly as printed.
* The ECE revised 6th-sem sheet prints `BXX685`/`BXXL606`; the codes from the ECE 5-8 scheme (`BEC685`) were used where the
  same course exists, otherwise the printed code was kept.
* The 2022 template also defines a "Scheme B" (two-semester internship). Only Scheme A (the default, in every branch PDF) is
  recorded.

## Gaps (could not be verified from an official document; nothing was invented)

### 2022 scheme
* No 3rd-8th semester scheme PDF is published on vtu.ac.in for: Medical Electronics (MDE), Automation and Robotics (AR; only
  circulars), Manufacturing Science & Engineering (MSE), Petrochem Engineering (PCE), Energy Engineering (ENE), Ceramics and
  Cement Technology (CCT), Construction Technology & Management (CTM), Environmental Engineering (ENV). Only their first-year
  stream rows (sem 1-2) are recorded.
* Industrial IoT (IIOT) and Electronics & Communication (Advanced Communication Technology) (ECACT): only the 3rd-4th sem scheme
  is published; sem 5-8 missing. Electronics & Computer Engineering (ECM): no sem 8 table published. Smart Agritech (SAT):
  the 7-8 scheme link (78smartagrisch.pdf) returns 404, so sem 7-8 missing.
* Rows dropped because two overlapping title layers in the PDF could not be separated: ME `BME358B` (Introduction/Fundamentals
  of Virtual Reality), ME `BME456D`, BME `BBM306D`, RA `BRA456C` (SCADA / Signal conditioning), VLSI `BEC613B`; VLSI sem 3
  `BEC301` (the mathematics course: its title cell is blank in the PDF).
* Sem-8 online PEC/OEC: VTU publishes the course list per semester ("BOS will publish courses based on the availability"),
  so only the placeholder row is recorded for most branches.

### 2025 scheme
* VTU has published 3rd-8th semester tables only for the CSE-cluster programmes (CSE, ISE, AIML, AIDS, CSDS, CSAIML, CSAI,
  CSAIDS, CSCY, CSIOT, CSICB, DS, CS, CST, COMPE, CCE, CSBS, CSDG) and for ETE, Silk and Textile Technology. All other 2025
  programme PDFs contain sem 3-4 only, so sem 5-8 is missing for them (not yet published).
* No 2025 3rd-semester scheme for IPE, IEM, MSE, PCE, ENE, SAT (only first year recorded for those with a known stream).
* First year (sem 1-2) is NOT recorded for the interdisciplinary-stream programmes (AGE, AR, MT, RA, RAI, SAT) and for CIE
  (Civil & Infrastructure Engg): the 2025 first-year scheme does not say which stream-specific mathematics/physics/chemistry/
  drawing course they take.
* First-year inference to check: the 2025 Programme Specific Course (PSC 1Bxxx105x) and its lab must be "the course that
  corresponds to their admitted program stream"; we mapped CV/MIN -> 1BCIV105 + 1BMEML107, ME-stream -> 1BEME105 + 1BEMEL107
  (AE/ASE -> 1BEAE105, CHE -> 1BECHE105, ST/TX -> 1BETX105), EEE -> 1BBEE105, other EEE-stream -> 1BECE105, CSE-stream ->
  1BEIT105 + 1BPOPL107, BT -> 1BEBT105. Titles/codes are official; the per-programme mapping is our reading of the titles.
* Rows not parsed: EIE sem 3 mathematics (`1BMATEC301`), community project and NSS/PE/Yoga rows (broken table); BME sem 4
  Biology (garbled overlay); sem-8 internship options (`1BET803A-F` etc.); sem-8 online PEC/OEC kept as placeholders.
* The Scheme-B (two-semester internship) pages of the 2025 PDFs were skipped; only Scheme A is recorded.

### 2021 scheme
* No 2021 branch scheme PDF is linked for: CSE (Cyber Security), CSE (IoT), Computer Engineering, Computer & Communication
  Engineering, CSBS (circular only), EEE (the linked PDF is a scanned image, not transcribed), Industrial IoT, Medical
  Electronics, Marine, Automation & Robotics (circular only), Manufacturing Science, Petrochem, Nano Technology, CTM,
  Environmental Engg, Ceramics. Only the common first year (sem 1-2) is recorded for them.
* Sem 7 of AE, ASE, AU, AGE, CHE, ECE, ETE, ST, TX (and partly IPE/IEM/RA/RAI/MIN) is incomplete: those PDFs print two
  overlapping revisions of the sem-7 codes (e.g. `21AE72X` over `21AE73X`, `21AEP75` over `21AE76`), so the elective lists
  and project rows could not be read reliably and were left out.
* ECE/ETE sem 5-6: `21EC52`, `21EC54`, `21EC583`, `21EC584`, `21EC62` dropped (overlapping title layers); AU `21AU71` dropped.
* Biotechnology sem 5-7 tables not extracted (only partly); Mechatronics sem 3-6: the PDF table has no Credits/Total column
  printed, so only the Kannada/Constitution rows are recorded for sem 3-4 and nothing for sem 5-6.
* ASE sem 6 has only 1 row parsed (table not extracted).

### 2018 scheme
* ECE (`ec.pdf`) and ETE (`et.pdf`) are scanned images; not transcribed (only the common first year is recorded).
* Computer Engineering and Computer & Communication Engineering: VTU publishes 3rd-4th sem only. Data Science and CSE (Data
  Science): no sem 7 rows were extracted.
* Robotics & Automation (robo2018): one course with two overlapping titles (Mechatronics / Communication Systems) dropped.
* B.Tech programmes in VTU's own campus listed under the 2018 scheme: Robotics & Automation and CSBS recorded; "Mechanical &
  Smart Manufacturing" (2020syll/mec.pdf) not processed.

### 2017, 2015 (CBCS), 2014 and 2010 schemes
* Not processed in this pass (time). They are listed on https://vtu.ac.in/b-e-scheme-syllabus/ ("UG 3rd to 8th Semester Scheme
  and Syllabus (60:40 pattern) 2017 Scheme", "B.E Scheme & Syllabus ... CBCS 2015-16 Scheme", "UG Scheme and Syllabus (2010 &
  2014 Scheme)"); many of those files are scanned. Students of these schemes graduated long ago (only backlog candidates remain).

## Journey templates (data/journey_templates.json)

12 templates x 9 steps. 95 distinct resource URLs; every one was fetched on 2026-12-08 and returned HTTP 200 (curl -L, re-checked
at the end of the task), and each page's title/content was checked against its label (24 are VTU model question paper PDFs on
vtu.ac.in/pdf/QP/, opened and matched to the course code). Rejected during checking: 49 URLs (404s on VTU's own model-paper
page and on MIT OCW, bot-walled pages, home-page redirects). Two VTU papers are from older schemes (21EGH28, 17CPH39) because
the newer links on VTU's page are dead; the labels say so.

## Source keys (subjects.csv `source` column)

All accessed 2026-12-08 (HTTP 200, PDF downloaded and parsed). `rows` = number of subjects.csv rows citing the key.

| key | URL | rows |
|---|---|---|
| `vtu18_12` | https://vtu.ac.in/pdf/2018syll/12.pdf | 1008 |
| `vtu18_ad` | https://vtu.ac.in/pdf/2018syll/ad.pdf | 65 |
| `vtu18_ae` | https://vtu.ac.in/pdf/2018syll/ae.pdf | 63 |
| `vtu18_aero` | https://vtu.ac.in/pdf/2018syll/aero.pdf | 66 |
| `vtu18_aiml` | https://vtu.ac.in/pdf/2018syll/aiml.pdf | 65 |
| `vtu18_auto` | https://vtu.ac.in/pdf/2018syll/auto.pdf | 62 |
| `vtu18_biom` | https://vtu.ac.in/pdf/2018syll/biom.pdf | 66 |
| `vtu18_biotec` | https://vtu.ac.in/pdf/2018syll/biotec.pdf | 59 |
| `vtu18_ca` | https://vtu.ac.in/pdf/2018syll/ca.pdf | 65 |
| `vtu18_cd` | https://vtu.ac.in/pdf/2018syll/cd.pdf | 52 |
| `vtu18_ce` | https://vtu.ac.in/pdf/2018syll/ce.pdf | 24 |
| `vtu18_chem` | https://vtu.ac.in/pdf/2018syll/chem.pdf | 62 |
| `vtu18_ci` | https://vtu.ac.in/pdf/2018syll/ci.pdf | 65 |
| `vtu18_civil` | https://vtu.ac.in/pdf/2018syll/civil.pdf | 70 |
| `vtu18_cm` | https://vtu.ac.in/pdf/2018syll/cm.pdf | 24 |
| `vtu18_cs` | https://vtu.ac.in/pdf/2018syll/cs.pdf | 66 |
| `vtu18_csbs` | https://vtu.ac.in/pdf/2020syll/cs.pdf | 69 |
| `vtu18_ds` | https://vtu.ac.in/pdf/2018syll/ds.pdf | 52 |
| `vtu18_eee` | https://vtu.ac.in/pdf/2018syll/eee.pdf | 72 |
| `vtu18_eie` | https://vtu.ac.in/pdf/2018syll/eie.pdf | 66 |
| `vtu18_ic` | https://vtu.ac.in/pdf/2018syll/ic.pdf | 67 |
| `vtu18_iem` | https://vtu.ac.in/pdf/2018syll/iem.pdf | 66 |
| `vtu18_ipe` | https://vtu.ac.in/pdf/2018syll/ipe.pdf | 62 |
| `vtu18_is` | https://vtu.ac.in/pdf/2018syll/is.pdf | 65 |
| `vtu18_marine` | https://vtu.ac.in/pdf/2018syll/marine.pdf | 65 |
| `vtu18_mech` | https://vtu.ac.in/wp-content/uploads/2021/08/mech-1.pdf | 69 |
| `vtu18_mecha` | https://vtu.ac.in/pdf/2018syll/mecha.pdf | 69 |
| `vtu18_mee` | https://vtu.ac.in/pdf/2018syll/mee.pdf | 66 |
| `vtu18_minning` | https://vtu.ac.in/pdf/2018syll/minning.pdf | 60 |
| `vtu18_mse` | https://vtu.ac.in/pdf/2018syll/mse.pdf | 62 |
| `vtu18_nano` | https://vtu.ac.in/pdf/2018syll/nano.pdf | 61 |
| `vtu18_petro` | https://vtu.ac.in/pdf/2018syll/petro.pdf | 62 |
| `vtu18_robo` | https://vtu.ac.in/wp-content/uploads/2024/04/robo2018-1-1.pdf | 66 |
| `vtu18_silk` | https://vtu.ac.in/pdf/2018syll/silk.pdf | 64 |
| `vtu18_text` | https://vtu.ac.in/pdf/2018syll/text.pdf | 64 |
| `vtu21_aeosch` | https://vtu.ac.in/pdf/2021syll/aeosch.pdf | 59 |
| `vtu21_aerosch` | https://vtu.ac.in/pdf/2021syll/aerosch.pdf | 50 |
| `vtu21_agrisch` | https://vtu.ac.in/pdf/2021syll/agrisch.pdf | 58 |
| `vtu21_aidssch` | https://vtu.ac.in/pdf/2021syll/aidssch.pdf | 63 |
| `vtu21_aimlsch` | https://vtu.ac.in/pdf/2021syll/aimlsch.pdf | 63 |
| `vtu21_autosch` | https://vtu.ac.in/pdf/2021syll/autosch.pdf | 59 |
| `vtu21_biomedsch` | https://vtu.ac.in/pdf/2021syll/biomedsch.pdf | 72 |
| `vtu21_biotecschsyll` | https://vtu.ac.in/pdf/2021syll/biotecschsyll.pdf | 23 |
| `vtu21_chemsch` | https://vtu.ac.in/pdf/2021syll/chemsch.pdf | 57 |
| `vtu21_civschsyll` | https://vtu.ac.in/pdf/2021syll/civschsyll.pdf | 77 |
| `vtu21_csdsch` | https://vtu.ac.in/pdf/2021syll/csdsch.pdf | 63 |
| `vtu21_cseaimlsch` | https://vtu.ac.in/pdf/2021syll/cseaimlsch.pdf | 63 |
| `vtu21_cseaisch` | https://vtu.ac.in/pdf/2021syll/cseaisch.pdf | 63 |
| `vtu21_csedssch` | https://vtu.ac.in/pdf/2021syll/csedssch.pdf | 63 |
| `vtu21_cseiotsch` | https://vtu.ac.in/pdf/2021syll/cseiotsch.pdf | 63 |
| `vtu21_csesch` | https://vtu.ac.in/pdf/2021syll/csesch.pdf | 63 |
| `vtu21_dssch` | https://vtu.ac.in/pdf/2021syll/dssch.pdf | 63 |
| `vtu21_ecschsyll` | https://vtu.ac.in/pdf/2021syll/ecschsyll.pdf | 54 |
| `vtu21_eiesch` | https://vtu.ac.in/pdf/2021syll/eiesch.pdf | 71 |
| `vtu21_iemsch` | https://vtu.ac.in/pdf/2021syll/iemsch.pdf | 44 |
| `vtu21_ipesch` | https://vtu.ac.in/pdf/2021syll/ipesch.pdf | 44 |
| `vtu21_isesch` | https://vtu.ac.in/pdf/2021syll/isesch.pdf | 63 |
| `vtu21_mechsch` | https://vtu.ac.in/pdf/2021syll/mechsch.pdf | 67 |
| `vtu21_mectronisch` | https://vtu.ac.in/pdf/2021syll/mectronisch.pdf | 24 |
| `vtu21_miningschsyll` | https://vtu.ac.in/pdf/2021syll/miningschsyll.pdf | 65 |
| `vtu21_robosch` | https://vtu.ac.in/pdf/2021syll/robosch.pdf | 59 |
| `vtu21_robosch38` | https://vtu.ac.in/pdf/2021syll/robosch38.pdf | 63 |
| `vtu21_schemecommon` | https://vtu.ac.in/pdf/2021syll/schemecommon.pdf | 1504 |
| `vtu21_silksch` | https://vtu.ac.in/pdf/2021syll/silksch.pdf | 51 |
| `vtu21_smartsch` | https://vtu.ac.in/pdf/2021syll/smartsch.pdf | 62 |
| `vtu21_tcschsyll` | https://vtu.ac.in/pdf/2021syll/tcschsyll.pdf | 57 |
| `vtu21_textsch` | https://vtu.ac.in/pdf/2021syll/textsch.pdf | 56 |
| `vtu22_34aerossch` | https://vtu.ac.in/pdf/2022_3to8/34aerossch.pdf | 34 |
| `vtu22_34agrisch` | https://vtu.ac.in/pdf/2022_3to8/34agrisch.pdf | 34 |
| `vtu22_34eesch` | https://vtu.ac.in/pdf/2022_3to8/34eesch.pdf | 34 |
| `vtu22_34eisch` | https://vtu.ac.in/pdf/2022_3to8/34eisch.pdf | 34 |
| `vtu22_34marinesch` | https://vtu.ac.in/pdf/2022_3to8/34marinesch.pdf | 34 |
| `vtu22_34mechasch` | https://vtu.ac.in/pdf/2022_3to8/34mechasch.pdf | 34 |
| `vtu22_38aidssch` | https://vtu.ac.in/pdf/2022_3to8/38aidssch.pdf | 76 |
| `vtu22_38aimlsch` | https://vtu.ac.in/pdf/2022_3to8/38aimlsch.pdf | 76 |
| `vtu22_38ccesch` | https://vtu.ac.in/pdf/2022_3to8/38ccesch.pdf | 75 |
| `vtu22_38cesch` | https://vtu.ac.in/pdf/2022_3to8/38cesch.pdf | 75 |
| `vtu22_38csbssch` | https://vtu.ac.in/pdf/2022_3to8/38csbssch.pdf | 75 |
| `vtu22_38csdsch` | https://vtu.ac.in/pdf/2022_3to8/38csdsch.pdf | 75 |
| `vtu22_38cseaimlsch` | https://vtu.ac.in/pdf/2022_3to8/38cseaimlsch.pdf | 76 |
| `vtu22_38cseaisch` | https://vtu.ac.in/pdf/2022_3to8/38cseaisch.pdf | 76 |
| `vtu22_38csebctsch` | https://vtu.ac.in/pdf/2022_3to8/38csebctsch.pdf | 75 |
| `vtu22_38csedssch` | https://vtu.ac.in/pdf/2022_3to8/38csedssch.pdf | 76 |
| `vtu22_38csesch` | https://vtu.ac.in/pdf/2022_3to8/38csesch.pdf | 150 |
| `vtu22_38cssch` | https://vtu.ac.in/pdf/2022_3to8/38cssch.pdf | 75 |
| `vtu22_38cybersch` | https://vtu.ac.in/pdf/2022_3to8/38cybersch.pdf | 154 |
| `vtu22_38dssch` | https://vtu.ac.in/pdf/2022_3to8/38dssch.pdf | 76 |
| `vtu22_38iotsch` | https://vtu.ac.in/pdf/2022_3to8/38iotsch.pdf | 75 |
| `vtu22_38issch` | https://vtu.ac.in/pdf/2022_3to8/38issch.pdf | 75 |
| `vtu22_56raisch` | https://vtu.ac.in/pdf/2022_3to8/56raisch.pdf | 34 |
| `vtu22_58aerossch` | https://vtu.ac.in/pdf/2022_3to8/58aerossch.pdf | 43 |
| `vtu22_58agrisch` | https://vtu.ac.in/pdf/2022_3to8/58agrisch.pdf | 46 |
| `vtu22_58autossch` | https://vtu.ac.in/pdf/2022_3to8/58autossch.pdf | 42 |
| `vtu22_58chemsch` | https://vtu.ac.in/pdf/2022_3to8/58chemsch.pdf | 43 |
| `vtu22_58civsch` | https://vtu.ac.in/pdf/2022_3to8/58civsch.pdf | 46 |
| `vtu22_58eesch` | https://vtu.ac.in/pdf/2022_3to8/58eesch.pdf | 43 |
| `vtu22_58eissch` | https://vtu.ac.in/pdf/2022_3to8/58eissch.pdf | 43 |
| `vtu22_58marinesch` | https://vtu.ac.in/pdf/2022_3to8/58marinesch.pdf | 41 |
| `vtu22_58mechasch` | https://vtu.ac.in/pdf/2022_3to8/58mechasch.pdf | 43 |
| `vtu22_58mecsch` | https://vtu.ac.in/pdf/2022_3to8/58mecsch.pdf | 43 |
| `vtu22_58miningsch` | https://vtu.ac.in/pdf/2022_3to8/58miningsch.pdf | 42 |
| `vtu22_58robosch` | https://vtu.ac.in/pdf/2022_3to8/58robosch.pdf | 43 |
| `vtu22_58smartsch` | https://vtu.ac.in/pdf/2022_3to8/58smartsch.pdf | 29 |
| `vtu22_5biomedsch` | https://vtu.ac.in/pdf/2022_3to8/5biomedsch.pdf | 46 |
| `vtu22_5ecesch` | https://vtu.ac.in/pdf/2022_3to8/5ecesch.pdf | 14 |
| `vtu22_5encsch` | https://vtu.ac.in/pdf/2022_3to8/5encsch.pdf | 31 |
| `vtu22_5etsch` | https://vtu.ac.in/pdf/2022_3to8/5etsch.pdf | 28 |
| `vtu22_5vlsisch` | https://vtu.ac.in/pdf/2022_3to8/5vlsisch.pdf | 30 |
| `vtu22_6ecesch` | https://vtu.ac.in/pdf/2022_3to8/6ecesch.pdf | 13 |
| `vtu22_6etsch` | https://vtu.ac.in/pdf/2022_3to8/6etsch.pdf | 40 |
| `vtu22_78raisch` | https://vtu.ac.in/pdf/2022_3to8/78raisch.pdf | 15 |
| `vtu22_7ecesch` | https://vtu.ac.in/pdf/2022_3to8/7ecesch.pdf | 12 |
| `vtu22_7encsch` | https://vtu.ac.in/pdf/2022_3to8/7encsch.pdf | 9 |
| `vtu22_7etsch` | https://vtu.ac.in/pdf/2022_3to8/7etsch.pdf | 24 |
| `vtu22_7vlsisch` | https://vtu.ac.in/pdf/2022_3to8/7vlsisch.pdf | 12 |
| `vtu22_actsch` | https://vtu.ac.in/pdf/2022_3to8/actsch.pdf | 34 |
| `vtu22_aeroch` | https://vtu.ac.in/pdf/2022_3to8/aeroch.pdf | 74 |
| `vtu22_autosch` | https://vtu.ac.in/pdf/2022_3to8/autosch.pdf | 34 |
| `vtu22_biomedsch` | https://vtu.ac.in/pdf/2022_3to8/biomedsch.pdf | 33 |
| `vtu22_biotechsch` | https://vtu.ac.in/pdf/2022_3to8/biotechsch.pdf | 77 |
| `vtu22_chemsch` | https://vtu.ac.in/pdf/2022_3to8/chemsch.pdf | 35 |
| `vtu22_civsch` | https://vtu.ac.in/pdf/2022_3to8/civsch.pdf | 34 |
| `vtu22_csesch` | https://vtu.ac.in/pdf/2022syll/csesch.pdf | 1140 |
| `vtu22_cvsch` | https://vtu.ac.in/pdf/2022syll/cvsch.pdf | 300 |
| `vtu22_ecesch` | https://vtu.ac.in/pdf/2022_3to8/ecesch.pdf | 34 |
| `vtu22_elecsch` | https://vtu.ac.in/pdf/2022syll/elecsch.pdf | 672 |
| `vtu22_enccsch` | https://vtu.ac.in/pdf/2022_3to8/enccsch.pdf | 34 |
| `vtu22_etsch` | https://vtu.ac.in/pdf/2022_3to8/etsch.pdf | 68 |
| `vtu22_iemsch` | https://vtu.ac.in/pdf/2022_3to8/iemsch.pdf | 76 |
| `vtu22_indiotsch` | https://vtu.ac.in/pdf/2022_3to8/indiotsch.pdf | 32 |
| `vtu22_ipesch` | https://vtu.ac.in/pdf/2022_3to8/ipesch.pdf | 76 |
| `vtu22_mechsch` | https://vtu.ac.in/pdf/2022syll/mechsch.pdf | 1200 |
| `vtu22_mecsch` | https://vtu.ac.in/pdf/2022_3to8/mecsch.pdf | 33 |
| `vtu22_miningsch` | https://vtu.ac.in/pdf/2022_3to8/miningsch.pdf | 30 |
| `vtu22_raisch` | https://vtu.ac.in/pdf/2022_3to8/raisch.pdf | 30 |
| `vtu22_robosch` | https://vtu.ac.in/pdf/2022_3to8/robosch.pdf | 33 |
| `vtu22_silksch` | https://vtu.ac.in/pdf/2022_3to8/silksch.pdf | 77 |
| `vtu22_smartsch` | https://vtu.ac.in/pdf/2022_3to8/smartsch.pdf | 34 |
| `vtu22_smmsch` | https://vtu.ac.in/pdf/2022_3to8/smmsch.pdf | 69 |
| `vtu22_textsch` | https://vtu.ac.in/pdf/2022_3to8/textsch.pdf | 77 |
| `vtu22_vlsisch` | https://vtu.ac.in/pdf/2022_3to8/vlsisch.pdf | 33 |
| `vtu25_34actsch` | https://vtu.ac.in/pdf/2025syll3to8/34actsch.pdf | 29 |
| `vtu25_34aeronsch` | https://vtu.ac.in/pdf/2025syll3to8/34aeronsch.pdf | 33 |
| `vtu25_34agrisch` | https://vtu.ac.in/pdf/2025syll3to8/34agrisch.pdf | 30 |
| `vtu25_34aidssch` | https://vtu.ac.in/pdf/2025syll3to8/34aidssch.pdf | 71 |
| `vtu25_34aimlsch` | https://vtu.ac.in/pdf/2025syll3to8/34aimlsch.pdf | 71 |
| `vtu25_34arsch` | https://vtu.ac.in/pdf/2025syll3to8/34arsch.pdf | 25 |
| `vtu25_34assch` | https://vtu.ac.in/pdf/2025syll3to8/34assch.pdf | 33 |
| `vtu25_34autosch` | https://vtu.ac.in/pdf/2025syll3to8/34autosch.pdf | 33 |
| `vtu25_34biomedcsch` | https://vtu.ac.in/pdf/2025syll3to8/34biomedcsch.pdf | 25 |
| `vtu25_34biotecsch` | https://vtu.ac.in/pdf/2025syll3to8/34biotecsch.pdf | 29 |
| `vtu25_34ccesch` | https://vtu.ac.in/pdf/2025syll3to8/34ccesch.pdf | 68 |
| `vtu25_34cesch` | https://vtu.ac.in/pdf/2025syll3to8/34cesch.pdf | 68 |
| `vtu25_34chemsch` | https://vtu.ac.in/pdf/2025syll3to8/34chemsch.pdf | 31 |
| `vtu25_34civilsch` | https://vtu.ac.in/pdf/2025syll3to8/34civilsch.pdf | 30 |
| `vtu25_34csai` | https://vtu.ac.in/pdf/2025syll3to8/34csai.pdf | 71 |
| `vtu25_34csbssch` | https://vtu.ac.in/pdf/2025syll3to8/34csbssch.pdf | 69 |
| `vtu25_34cscybersch` | https://vtu.ac.in/pdf/2025syll3to8/34cscybersch.pdf | 68 |
| `vtu25_34csdssch` | https://vtu.ac.in/pdf/2025syll3to8/34csdssch.pdf | 68 |
| `vtu25_34cseaidssch` | https://vtu.ac.in/pdf/2025syll3to8/34cseaidssch.pdf | 71 |
| `vtu25_34cseaimlsch` | https://vtu.ac.in/pdf/2025syll3to8/34cseaimlsch.pdf | 71 |
| `vtu25_34csedssch` | https://vtu.ac.in/pdf/2025syll3to8/34csedssch.pdf | 70 |
| `vtu25_34cseiotblocksch` | https://vtu.ac.in/pdf/2025syll3to8/34cseiotblocksch.pdf | 68 |
| `vtu25_34csesch` | https://vtu.ac.in/pdf/2025syll3to8/34csesch.pdf | 67 |
| `vtu25_34csiotsch` | https://vtu.ac.in/pdf/2025syll3to8/34csiotsch.pdf | 68 |
| `vtu25_34cssch` | https://vtu.ac.in/pdf/2025syll3to8/34cssch.pdf | 69 |
| `vtu25_34cstsch` | https://vtu.ac.in/pdf/2025syll3to8/34cstsch.pdf | 67 |
| `vtu25_34dssch` | https://vtu.ac.in/pdf/2025syll3to8/34dssch.pdf | 71 |
| `vtu25_34ecesch` | https://vtu.ac.in/pdf/2025syll3to8/34ecesch.pdf | 33 |
| `vtu25_34ecsch` | https://vtu.ac.in/pdf/2025syll3to8/34ecsch.pdf | 29 |
| `vtu25_34eeesch` | https://vtu.ac.in/pdf/2025syll3to8/34eeesch.pdf | 30 |
| `vtu25_34eiesch` | https://vtu.ac.in/pdf/2025syll3to8/34eiesch.pdf | 23 |
| `vtu25_34etcsch` | https://vtu.ac.in/pdf/2025syll3to8/34etcsch.pdf | 77 |
| `vtu25_34iotsch` | https://vtu.ac.in/pdf/2025syll3to8/34iotsch.pdf | 30 |
| `vtu25_34issch` | https://vtu.ac.in/pdf/2025syll3to8/34issch.pdf | 67 |
| `vtu25_34marinesch` | https://vtu.ac.in/pdf/2025syll3to8/34marinesch.pdf | 33 |
| `vtu25_34mechatsch` | https://vtu.ac.in/pdf/2025syll3to8/34mechatsch.pdf | 27 |
| `vtu25_34mecsch` | https://vtu.ac.in/pdf/2025syll3to8/34mecsch.pdf | 33 |
| `vtu25_34meesch` | https://vtu.ac.in/pdf/2025syll3to8/34meesch.pdf | 29 |
| `vtu25_34msmsch` | https://vtu.ac.in/pdf/2025syll3to8/34msmsch.pdf | 33 |
| `vtu25_34raisch` | https://vtu.ac.in/pdf/2025syll3to8/34raisch.pdf | 27 |
| `vtu25_34rasch` | https://vtu.ac.in/pdf/2025syll3to8/34rasch.pdf | 25 |
| `vtu25_34silksch` | https://vtu.ac.in/pdf/2025syll3to8/34silksch.pdf | 71 |
| `vtu25_34textsch` | https://vtu.ac.in/pdf/2025syll3to8/34textsch.pdf | 71 |
| `vtu25_34vlsisch` | https://vtu.ac.in/pdf/2025syll3to8/34vlsisch.pdf | 33 |
| `vtu25_38ciesch` | https://vtu.ac.in/pdf/2025syll3to8/38ciesch.pdf | 31 |
| `vtu25_38miningsch` | https://vtu.ac.in/pdf/2025syll3to8/38miningsch.pdf | 33 |
| `vtu25_chemcyc` | https://vtu.ac.in/pdf/UG2024/chemcyc.pdf | 540 |
| `vtu25_phycyc` | https://vtu.ac.in/pdf/UG2024/phycyc.pdf | 1170 |

## Coverage: branch x semester -> rows captured

Counts include every elective option and every alternative listed in the scheme (e.g. physics-group and chemistry-group courses of the first year, the NSS/PE/Yoga choice), so they are larger than the number of courses one student takes. 0 = not captured (see gaps).

### Scheme 2022

| branch | name | s1 | s2 | s3 | s4 | s5 | s6 | s7 | s8 | official | secondary |
|---|---|---|---|---|---|---|---|---|---|---|---|
| CSE | Computer Science & Engineering | 30 | 30 | 15 | 17 | 14 | 17 | 9 | 3 | 135 | 0 |
| ISE | Information Science & Engineering | 30 | 30 | 15 | 17 | 14 | 17 | 9 | 3 | 135 | 0 |
| AIML | Artificial Intelligence and Machine Learning | 30 | 30 | 16 | 17 | 14 | 17 | 9 | 3 | 136 | 0 |
| AIDS | Artificial Intelligence & Data Science | 30 | 30 | 16 | 17 | 14 | 17 | 9 | 3 | 136 | 0 |
| CSDS | CSE (Data Science) | 30 | 30 | 16 | 17 | 14 | 17 | 9 | 3 | 136 | 0 |
| CSAIML | CSE (Artificial Intelligence & Machine Learning) | 30 | 30 | 16 | 17 | 14 | 17 | 9 | 3 | 136 | 0 |
| CSAI | CSE (Artificial Intelligence) | 30 | 30 | 16 | 17 | 14 | 17 | 9 | 3 | 136 | 0 |
| CSCY | CSE (Cyber Security) | 30 | 30 | 15 | 17 | 14 | 17 | 9 | 5 | 137 | 0 |
| CSIOT | Computer Science & Engineering (IoT) | 30 | 30 | 15 | 17 | 14 | 17 | 9 | 3 | 135 | 0 |
| CSICB | CSE (IoT & Cyber Security including Block Chain Technology) | 30 | 30 | 15 | 17 | 14 | 17 | 9 | 3 | 135 | 0 |
| DS | Data Science | 30 | 30 | 16 | 17 | 14 | 17 | 9 | 3 | 136 | 0 |
| CS | Computer Science | 30 | 30 | 15 | 17 | 14 | 17 | 9 | 3 | 135 | 0 |
| COMPE | Computer Engineering | 30 | 30 | 15 | 17 | 14 | 17 | 9 | 3 | 135 | 0 |
| CCE | Computer & Communication Engineering | 30 | 30 | 15 | 17 | 14 | 17 | 9 | 3 | 135 | 0 |
| CSBS | Computer Science & Business System | 30 | 30 | 15 | 17 | 14 | 17 | 9 | 3 | 135 | 0 |
| CSDG | Computer Science & Design | 30 | 30 | 15 | 17 | 14 | 17 | 9 | 3 | 135 | 0 |
| BT | Biotechnology | 30 | 30 | 17 | 17 | 14 | 17 | 9 | 3 | 137 | 0 |
| CST | Computer Science & Technology | 30 | 30 | 15 | 17 | 14 | 17 | 9 | 3 | 135 | 0 |
| CYS | Cyber Security | 30 | 30 | 15 | 17 | 14 | 17 | 9 | 5 | 137 | 0 |
| ECE | Electronics & Communication Engineering | 30 | 30 | 17 | 17 | 14 | 13 | 9 | 3 | 133 | 0 |
| EEE | Electrical & Electronics Engineering | 30 | 30 | 17 | 17 | 14 | 17 | 9 | 3 | 137 | 0 |
| EIE | Electronics & Instrumentation Engineering | 31 | 31 | 17 | 17 | 14 | 14 | 9 | 6 | 139 | 0 |
| ETE | Electronics & Telecommunication Engineering | 30 | 30 | 17 | 17 | 14 | 20 | 9 | 3 | 140 | 0 |
| BME | Biomedical Engineering | 30 | 30 | 16 | 17 | 14 | 17 | 9 | 6 | 139 | 0 |
| IIOT | Industrial IoT | 31 | 31 | 16 | 16 | 0 | 0 | 0 | 0 | 94 | 0 |
| VLSI | Electronics Engineering (VLSI Design and Technology) | 31 | 31 | 16 | 17 | 14 | 16 | 9 | 3 | 137 | 0 |
| ECACT | Electronics & Communication (Advanced Communication Technology) | 31 | 31 | 17 | 17 | 0 | 0 | 0 | 0 | 96 | 0 |
| ECM | Electronics & Computer Engineering | 31 | 31 | 17 | 17 | 14 | 17 | 9 | 0 | 136 | 0 |
| MDE | Medical Electronics Engineering | 30 | 30 | 0 | 0 | 0 | 0 | 0 | 0 | 60 | 0 |
| TCE | Telecommunication Engineering | 31 | 31 | 17 | 17 | 14 | 20 | 9 | 3 | 142 | 0 |
| ME | Mechanical Engineering | 30 | 30 | 16 | 17 | 14 | 17 | 9 | 3 | 136 | 0 |
| AE | Aeronautical Engineering | 30 | 30 | 17 | 17 | 13 | 15 | 9 | 3 | 134 | 0 |
| ASE | Aerospace Engineering | 30 | 30 | 17 | 17 | 14 | 17 | 9 | 3 | 137 | 0 |
| AGE | Agricultural Engineering | 30 | 30 | 17 | 17 | 14 | 17 | 9 | 6 | 140 | 0 |
| AU | Automobile Engineering | 30 | 30 | 17 | 17 | 14 | 16 | 9 | 3 | 136 | 0 |
| CHE | Chemical Engineering | 30 | 30 | 17 | 18 | 14 | 17 | 9 | 3 | 138 | 0 |
| IPE | Industrial & Production Engineering | 30 | 30 | 17 | 17 | 14 | 16 | 9 | 3 | 136 | 0 |
| IEM | Industrial Engineering & Management | 30 | 30 | 17 | 17 | 14 | 16 | 9 | 3 | 136 | 0 |
| MRE | Marine Engineering | 30 | 30 | 17 | 17 | 14 | 15 | 9 | 3 | 135 | 0 |
| MSM | Mechanical & Smart Manufacturing | 30 | 30 | 15 | 15 | 13 | 15 | 8 | 3 | 129 | 0 |
| MT | Mechatronics | 30 | 30 | 17 | 17 | 14 | 17 | 9 | 3 | 137 | 0 |
| RA | Robotics & Automation | 30 | 30 | 17 | 16 | 14 | 17 | 9 | 3 | 136 | 0 |
| RAI | Robotics and Artificial Intelligence | 30 | 30 | 14 | 16 | 14 | 20 | 9 | 6 | 139 | 0 |
| ST | Silk Technology | 30 | 30 | 17 | 17 | 14 | 17 | 9 | 3 | 137 | 0 |
| TX | Textile Technology | 30 | 30 | 17 | 17 | 14 | 17 | 9 | 3 | 137 | 0 |
| SAT | Smart Agritech | 30 | 30 | 17 | 17 | 14 | 15 | 0 | 0 | 123 | 0 |
| AR | Automation and Robotics | 30 | 30 | 0 | 0 | 0 | 0 | 0 | 0 | 60 | 0 |
| MSE | Manufacturing Science & Engineering | 30 | 30 | 0 | 0 | 0 | 0 | 0 | 0 | 60 | 0 |
| PCE | Petrochem Engineering | 30 | 30 | 0 | 0 | 0 | 0 | 0 | 0 | 60 | 0 |
| ENE | Energy Engineering | 30 | 30 | 0 | 0 | 0 | 0 | 0 | 0 | 60 | 0 |
| CV | Civil Engineering | 30 | 30 | 17 | 17 | 14 | 17 | 9 | 6 | 140 | 0 |
| MIN | Mining Engineering | 30 | 30 | 14 | 16 | 13 | 17 | 9 | 3 | 132 | 0 |
| CCT | Ceramics and Cement Technology | 30 | 30 | 0 | 0 | 0 | 0 | 0 | 0 | 60 | 0 |
| CTM | Construction Technology & Management | 30 | 30 | 0 | 0 | 0 | 0 | 0 | 0 | 60 | 0 |
| ENV | Environmental Engineering | 30 | 30 | 0 | 0 | 0 | 0 | 0 | 0 | 60 | 0 |

### Scheme 2025

| branch | name | s1 | s2 | s3 | s4 | s5 | s6 | s7 | s8 | official | secondary |
|---|---|---|---|---|---|---|---|---|---|---|---|
| CSE | Computer Science & Engineering | 19 | 19 | 13 | 14 | 11 | 14 | 12 | 3 | 105 | 0 |
| ISE | Information Science & Engineering | 19 | 19 | 13 | 14 | 11 | 14 | 12 | 3 | 105 | 0 |
| AIML | Artificial Intelligence and Machine Learning | 19 | 19 | 14 | 16 | 11 | 15 | 12 | 3 | 109 | 0 |
| AIDS | Artificial Intelligence & Data Science | 19 | 19 | 14 | 16 | 11 | 15 | 12 | 3 | 109 | 0 |
| CSDS | CSE (Data Science) | 19 | 19 | 14 | 15 | 11 | 15 | 12 | 3 | 108 | 0 |
| CSAIML | CSE (Artificial Intelligence & Machine Learning) | 19 | 19 | 14 | 16 | 11 | 15 | 12 | 3 | 109 | 0 |
| CSAI | CSE (Artificial Intelligence) | 19 | 19 | 14 | 16 | 11 | 15 | 12 | 3 | 109 | 0 |
| CSAIDS | CSE (Artificial Intelligence & Data Science) | 19 | 19 | 14 | 16 | 11 | 15 | 12 | 3 | 109 | 0 |
| CSCY | CSE (Cyber Security) | 19 | 19 | 13 | 14 | 11 | 15 | 12 | 3 | 106 | 0 |
| CSIOT | Computer Science & Engineering (IoT) | 19 | 19 | 13 | 14 | 11 | 15 | 12 | 3 | 106 | 0 |
| CSICB | CSE (IoT & Cyber Security including Block Chain Technology) | 19 | 19 | 13 | 14 | 11 | 15 | 12 | 3 | 106 | 0 |
| DS | Data Science | 19 | 19 | 14 | 16 | 11 | 15 | 12 | 3 | 109 | 0 |
| CS | Computer Science | 19 | 19 | 13 | 15 | 11 | 15 | 12 | 3 | 107 | 0 |
| CST | Computer Science and Technology | 19 | 19 | 13 | 14 | 11 | 14 | 12 | 3 | 105 | 0 |
| COMPE | Computer Engineering | 19 | 19 | 13 | 14 | 11 | 15 | 12 | 3 | 106 | 0 |
| CCE | Computer & Communication Engineering | 19 | 19 | 13 | 14 | 11 | 15 | 12 | 3 | 106 | 0 |
| CSBS | Computer Science & Business System | 19 | 19 | 13 | 15 | 11 | 15 | 12 | 3 | 107 | 0 |
| CSDG | Computer Science & Design | 19 | 19 | 13 | 14 | 11 | 15 | 12 | 3 | 106 | 0 |
| BT | Biotechnology | 19 | 19 | 16 | 13 | 0 | 0 | 0 | 0 | 67 | 0 |
| ECE | Electronics & Communication Engineering | 19 | 19 | 16 | 13 | 0 | 0 | 0 | 0 | 67 | 0 |
| EEE | Electrical & Electronics Engineering | 19 | 19 | 16 | 14 | 0 | 0 | 0 | 0 | 68 | 0 |
| EIE | Electronics & Instrumentation Engineering | 19 | 19 | 6 | 17 | 0 | 0 | 0 | 0 | 61 | 0 |
| ETE | Electronics & Telecommunication Engineering | 19 | 19 | 16 | 14 | 11 | 15 | 12 | 9 | 115 | 0 |
| BME | Biomedical Engineering | 19 | 19 | 13 | 12 | 0 | 0 | 0 | 0 | 63 | 0 |
| IIOT | Industrial IoT | 19 | 19 | 16 | 14 | 0 | 0 | 0 | 0 | 68 | 0 |
| MDE | Medical Electronics Engineering | 19 | 19 | 16 | 13 | 0 | 0 | 0 | 0 | 67 | 0 |
| VLSI | Electronics Engineering (VLSI Design and Technology) | 19 | 19 | 16 | 17 | 0 | 0 | 0 | 0 | 71 | 0 |
| ECACT | Electronics & Communication (Advanced Communication Technology) | 19 | 19 | 16 | 13 | 0 | 0 | 0 | 0 | 67 | 0 |
| ECM | Electronics & Computer Engineering | 19 | 19 | 16 | 17 | 0 | 0 | 0 | 0 | 71 | 0 |
| ME | Mechanical Engineering | 19 | 19 | 16 | 17 | 0 | 0 | 0 | 0 | 71 | 0 |
| AE | Aeronautical Engineering | 19 | 19 | 16 | 17 | 0 | 0 | 0 | 0 | 71 | 0 |
| ASE | Aerospace Engineering | 19 | 19 | 16 | 17 | 0 | 0 | 0 | 0 | 71 | 0 |
| AU | Automobile Engineering | 19 | 19 | 16 | 17 | 0 | 0 | 0 | 0 | 71 | 0 |
| CHE | Chemical Engineering | 19 | 19 | 17 | 14 | 0 | 0 | 0 | 0 | 69 | 0 |
| IPE | Industrial & Production Engineering | 19 | 19 | 0 | 0 | 0 | 0 | 0 | 0 | 38 | 0 |
| IEM | Industrial Engineering & Management | 19 | 19 | 0 | 0 | 0 | 0 | 0 | 0 | 38 | 0 |
| MSE | Manufacturing Science and Engineering | 19 | 19 | 0 | 0 | 0 | 0 | 0 | 0 | 38 | 0 |
| MRE | Marine Engineering | 19 | 19 | 16 | 17 | 0 | 0 | 0 | 0 | 71 | 0 |
| MSM | Mechanical & Smart Manufacturing | 19 | 19 | 16 | 17 | 0 | 0 | 0 | 0 | 71 | 0 |
| PCE | Petrochem Engineering | 19 | 19 | 0 | 0 | 0 | 0 | 0 | 0 | 38 | 0 |
| ST | Silk Technology | 19 | 19 | 13 | 14 | 11 | 12 | 12 | 9 | 109 | 0 |
| TX | Textile Technology | 19 | 19 | 13 | 14 | 11 | 12 | 12 | 9 | 109 | 0 |
| ENE | Energy Engineering | 19 | 19 | 0 | 0 | 0 | 0 | 0 | 0 | 38 | 0 |
| AGE | Agricultural Engineering | 0 | 0 | 16 | 14 | 0 | 0 | 0 | 0 | 30 | 0 |
| AR | Automation and Robotics | 0 | 0 | 13 | 12 | 0 | 0 | 0 | 0 | 25 | 0 |
| MT | Mechatronics | 0 | 0 | 13 | 14 | 0 | 0 | 0 | 0 | 27 | 0 |
| RA | Robotics & Automation | 0 | 0 | 13 | 12 | 0 | 0 | 0 | 0 | 25 | 0 |
| RAI | Robotics and Artificial Intelligence | 0 | 0 | 13 | 14 | 0 | 0 | 0 | 0 | 27 | 0 |
| SAT | Smart Agritech | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| CV | Civil Engineering | 19 | 19 | 16 | 14 | 0 | 0 | 0 | 0 | 68 | 0 |
| MIN | Mining Engineering | 19 | 19 | 16 | 17 | 0 | 0 | 0 | 0 | 71 | 0 |
| CIE | Civil & Infrastructure Engineering | 0 | 0 | 14 | 17 | 0 | 0 | 0 | 0 | 31 | 0 |

### Scheme 2021

| branch | name | s1 | s2 | s3 | s4 | s5 | s6 | s7 | s8 | official | secondary |
|---|---|---|---|---|---|---|---|---|---|---|---|
| CSE | Computer Science & Engineering | 16 | 16 | 12 | 12 | 9 | 11 | 14 | 5 | 95 | 0 |
| ISE | Information Science & Engineering | 16 | 16 | 12 | 12 | 9 | 11 | 14 | 5 | 95 | 0 |
| AIML | Artificial Intelligence and Machine Learning | 16 | 16 | 12 | 12 | 9 | 11 | 14 | 5 | 95 | 0 |
| AIDS | Artificial Intelligence & Data Science | 16 | 16 | 12 | 12 | 9 | 11 | 14 | 5 | 95 | 0 |
| CSDS | CSE (Data Science) | 16 | 16 | 12 | 12 | 9 | 11 | 14 | 5 | 95 | 0 |
| CSAIML | CSE (Artificial Intelligence & Machine Learning) | 16 | 16 | 12 | 12 | 9 | 11 | 14 | 5 | 95 | 0 |
| CSAI | CSE (Artificial Intelligence) | 16 | 16 | 12 | 12 | 9 | 11 | 14 | 5 | 95 | 0 |
| CSICB | CSE (IoT & Cyber Security including Block Chain Technology) | 16 | 16 | 12 | 12 | 9 | 11 | 14 | 5 | 95 | 0 |
| DS | Data Science | 16 | 16 | 12 | 12 | 9 | 11 | 14 | 5 | 95 | 0 |
| CSDG | Computer Science & Design | 16 | 16 | 12 | 12 | 9 | 11 | 14 | 5 | 95 | 0 |
| CSCY | CSE (Cyber Security) | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 32 | 0 |
| CSIOT | Computer Science & Engineering (IoT) | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 32 | 0 |
| COMPE | Computer Engineering | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 32 | 0 |
| CCE | Computer & Communication Engineering | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 32 | 0 |
| CSBS | Computer Science & Business System | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 32 | 0 |
| BT | Biotechnology | 16 | 16 | 10 | 10 | 0 | 0 | 0 | 3 | 55 | 0 |
| ECE | Electronics & Communication Engineering | 16 | 16 | 14 | 16 | 7 | 10 | 2 | 5 | 86 | 0 |
| ETE | Electronics & Telecommunication Engineering | 16 | 16 | 14 | 16 | 8 | 10 | 4 | 5 | 89 | 0 |
| EEE | Electrical & Electronics Engineering | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 32 | 0 |
| EIE | Electronics & Instrumentation Engineering | 16 | 16 | 14 | 15 | 11 | 12 | 14 | 5 | 103 | 0 |
| BME | Biomedical Engineering | 16 | 16 | 14 | 16 | 11 | 12 | 14 | 5 | 104 | 0 |
| IIOT | Industrial IoT | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 32 | 0 |
| MDE | Medical Electronics Engineering | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 32 | 0 |
| ME | Mechanical Engineering | 16 | 16 | 13 | 15 | 10 | 11 | 13 | 5 | 99 | 0 |
| AE | Aeronautical Engineering | 16 | 16 | 14 | 16 | 11 | 11 | 2 | 5 | 91 | 0 |
| ASE | Aerospace Engineering | 16 | 16 | 14 | 16 | 11 | 1 | 3 | 5 | 82 | 0 |
| AGE | Agricultural Engineering | 16 | 16 | 13 | 15 | 10 | 11 | 4 | 5 | 90 | 0 |
| AU | Automobile Engineering | 16 | 16 | 14 | 16 | 11 | 12 | 1 | 5 | 91 | 0 |
| CHE | Chemical Engineering | 16 | 16 | 14 | 14 | 9 | 11 | 4 | 5 | 89 | 0 |
| IPE | Industrial & Production Engineering | 16 | 16 | 8 | 11 | 6 | 8 | 6 | 5 | 76 | 0 |
| IEM | Industrial Engineering & Management | 16 | 16 | 8 | 11 | 6 | 8 | 6 | 5 | 76 | 0 |
| MRE | Marine Engineering | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 32 | 0 |
| MSM | Mechanical & Smart Manufacturing | 16 | 16 | 12 | 14 | 9 | 11 | 11 | 5 | 94 | 0 |
| MT | Mechatronics | 16 | 16 | 3 | 3 | 0 | 0 | 13 | 5 | 56 | 0 |
| RA | Robotics & Automation | 16 | 16 | 14 | 15 | 10 | 11 | 8 | 5 | 95 | 0 |
| RAI | Robotics and Artificial Intelligence | 16 | 16 | 13 | 15 | 9 | 10 | 8 | 4 | 91 | 0 |
| AR | Automation and Robotics | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 32 | 0 |
| ST | Silk Technology | 16 | 16 | 12 | 14 | 9 | 7 | 4 | 5 | 83 | 0 |
| TX | Textile Technology | 16 | 16 | 12 | 14 | 9 | 11 | 5 | 5 | 88 | 0 |
| MSE | Manufacturing Science & Engineering | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 32 | 0 |
| PCE | Petrochem Engineering | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 32 | 0 |
| NT | Nano Technology | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 32 | 0 |
| CV | Civil Engineering | 16 | 16 | 15 | 17 | 11 | 13 | 16 | 5 | 109 | 0 |
| MIN | Mining Engineering | 16 | 16 | 13 | 15 | 10 | 10 | 12 | 5 | 97 | 0 |
| CTM | Construction Technology & Management | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 32 | 0 |
| ENV | Environmental Engineering | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 32 | 0 |
| CCT | Ceramics and Cement Technology | 16 | 16 | 0 | 0 | 0 | 0 | 0 | 0 | 32 | 0 |

### Scheme 2018

| branch | name | s1 | s2 | s3 | s4 | s5 | s6 | s7 | s8 | official | secondary |
|---|---|---|---|---|---|---|---|---|---|---|---|
| CSE | Computer Science & Engineering | 14 | 14 | 12 | 11 | 9 | 12 | 14 | 8 | 94 | 0 |
| ISE | Information Science & Engineering | 14 | 14 | 12 | 11 | 9 | 11 | 14 | 8 | 93 | 0 |
| AIML | Artificial Intelligence and Machine Learning | 14 | 14 | 12 | 12 | 9 | 11 | 13 | 8 | 93 | 0 |
| CSAIML | CSE (Artificial Intelligence and Machine Learning) | 14 | 14 | 12 | 12 | 9 | 11 | 13 | 8 | 93 | 0 |
| CSAI | CSE (Artificial Intelligence) | 14 | 14 | 12 | 12 | 9 | 11 | 13 | 8 | 93 | 0 |
| AIDS | Artificial Intelligence and Data Science | 14 | 14 | 12 | 12 | 9 | 11 | 13 | 8 | 93 | 0 |
| DS | Data Science | 14 | 14 | 12 | 12 | 9 | 11 | 0 | 8 | 80 | 0 |
| CSDS | CSE (Data Science) | 14 | 14 | 12 | 12 | 9 | 11 | 0 | 8 | 80 | 0 |
| COMPE | Computer Engineering | 14 | 14 | 12 | 12 | 0 | 0 | 0 | 0 | 52 | 0 |
| CCE | Computer and Communication Engineering | 14 | 14 | 12 | 12 | 0 | 0 | 0 | 0 | 52 | 0 |
| CSICB | CSE (IoT Cyber Security with BlockChain Technology) | 14 | 14 | 12 | 12 | 9 | 12 | 14 | 8 | 95 | 0 |
| CSBS | Computer Science & Business System (B.Tech, VTU campus) | 14 | 14 | 12 | 12 | 9 | 12 | 15 | 9 | 97 | 0 |
| BT | Biotechnology | 14 | 14 | 12 | 12 | 9 | 8 | 11 | 7 | 87 | 0 |
| ECE | Electronics & Communication Engineering | 14 | 14 | 0 | 0 | 0 | 0 | 0 | 0 | 28 | 0 |
| ETE | Electronics & Telecommunication Engineering | 14 | 14 | 0 | 0 | 0 | 0 | 0 | 0 | 28 | 0 |
| EIE | Electronics & Instrumentation Engineering | 14 | 14 | 12 | 12 | 9 | 11 | 14 | 8 | 94 | 0 |
| BME | Biomedical Engineering | 14 | 14 | 12 | 12 | 9 | 11 | 14 | 8 | 94 | 0 |
| MDE | Medical Electronics Engineering | 14 | 14 | 12 | 12 | 9 | 11 | 14 | 8 | 94 | 0 |
| EEE | Electrical & Electronics Engineering | 14 | 14 | 12 | 12 | 9 | 14 | 16 | 9 | 100 | 0 |
| ME | Mechanical Engineering | 14 | 14 | 10 | 11 | 9 | 13 | 16 | 10 | 97 | 0 |
| AE | Aeronautical Engineering | 14 | 14 | 11 | 12 | 8 | 11 | 13 | 8 | 91 | 0 |
| ASE | Aerospace Engineering | 14 | 14 | 12 | 12 | 9 | 11 | 14 | 8 | 94 | 0 |
| AU | Automobile Engineering | 14 | 14 | 12 | 12 | 9 | 10 | 12 | 7 | 90 | 0 |
| CHE | Chemical Engineering | 14 | 14 | 12 | 12 | 9 | 10 | 12 | 7 | 90 | 0 |
| PCE | Petrochemical Engineering | 14 | 14 | 12 | 12 | 9 | 10 | 12 | 7 | 90 | 0 |
| IPE | Industrial & Production Engineering | 14 | 14 | 12 | 12 | 9 | 10 | 12 | 7 | 90 | 0 |
| IEM | Industrial Engineering & Management | 14 | 14 | 12 | 12 | 9 | 11 | 14 | 8 | 94 | 0 |
| MSE | Manufacturing Science & Engineering | 14 | 14 | 12 | 12 | 9 | 10 | 12 | 7 | 90 | 0 |
| MRE | Marine Engineering | 14 | 14 | 12 | 12 | 8 | 11 | 14 | 8 | 93 | 0 |
| MT | Mechatronics | 14 | 14 | 12 | 12 | 9 | 11 | 16 | 9 | 97 | 0 |
| RA | Robotics and Automation (B.Tech, VTU campus) | 14 | 14 | 11 | 10 | 9 | 12 | 16 | 8 | 94 | 0 |
| NT | Nano Technology | 14 | 14 | 12 | 12 | 9 | 10 | 11 | 7 | 89 | 0 |
| ST | Silk Technology | 14 | 14 | 12 | 12 | 9 | 12 | 12 | 7 | 92 | 0 |
| TX | Textile Technology | 14 | 14 | 12 | 12 | 9 | 12 | 12 | 7 | 92 | 0 |
| CV | Civil Engineering | 14 | 14 | 12 | 12 | 9 | 12 | 16 | 9 | 98 | 0 |
| MIN | Mining Engineering | 14 | 14 | 12 | 12 | 9 | 10 | 10 | 7 | 88 | 0 |

