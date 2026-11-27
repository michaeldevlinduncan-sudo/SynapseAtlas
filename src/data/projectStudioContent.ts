import type { Brief } from '../types/projectStudio';

/**
 * Curated Project Studio seed content ported verbatim from Claude's
 * reference-implementation.html (all dataset links verified 26 Nov 2026).
 * Do not paraphrase, extend, or invent templates, URLs, or pilot lessons.
 */
export const CURATED_PROJECT_TEMPLATES: Brief[] = [
  {
    id: 'ehg-labour',
    title: 'Early-warning signals before labour in uterine EHG',
    domains: ['Physiology'],
    levels: ['UG', 'MSc'],
    difficulty: 'Intermediate',
    skills: ['Python', 'Signal processing', 'Statistics'],
    kind: 'open',
    data: [
      {
        name: 'Term-Preterm EHG Database (300 recordings)',
        url: 'https://physionet.org/content/tpehgdb/1.0.1/',
        access: 'Open, PhysioNet',
        verified: true,
      },
      {
        name: 'Icelandic 16-electrode EHG Database (repeat recordings and labour)',
        url: 'https://physionet.org/content/ehgdb/1.0.0/',
        access: 'Open, PhysioNet',
        verified: true,
      },
    ],
    question:
      'Does the electrical activity of the uterus show critical slowing down (rising autocorrelation and variance) as labour approaches, or does labour start like a switch?',
    why: 'What triggers human labour is still unknown, and preterm birth is the leading cause of death in children under five. Competing theories predict different shapes of change before labour, so the shape is evidence.',
    borrowed: 'Early-warning signals for tipping points, from ecology and climate science.',
    hypothesis:
      'If labour is a tipping point, load-adjusted autocorrelation and variance of the EHG envelope rise as delivery approaches, beyond the effect of gestational age.',
    falsify:
      'No rise against crash-free reference windows, or a rise that disappears once maternal ECG contamination and contraction bursts are accounted for.',
    methods: [
      'Filter EHG to the uterine band (0.34–1 Hz) and compute a 1-second RMS envelope.',
      'Compute autocorrelation, variance and median frequency in 5-minute segments, and separately in the quietest segments.',
      'Regress each indicator on time to delivery, adjusting for gestational age at recording.',
      'Use the Icelandic repeat recordings to look within women, with induced deliveries as a control group.',
    ],
    focus: {
      data: 'Measure how much power sits at the maternal heart rate (about 1.1–1.6 Hz) before trusting any frequency feature.',
      baseline: 'Reproduce the known difference in median frequency between term and preterm recordings.',
      neg: 'Repeat the analysis in induced or caesarean deliveries, whose timing was set by clinicians.',
      sim: 'Simulate an envelope with a known slowing trend and check the indicators detect it at realistic noise.',
      main: 'Compare indicator levels over long windows, not changes between two nearby windows.',
    },
    risks: [
      'Few women are recorded close to labour, so power is limited.',
      'Contraction bursts inflate variance and autocorrelation.',
    ],
    stretch:
      "Master's: test spatial synchronisation across the 16 Icelandic electrodes, the direct test of the control-withdrawal theory of labour onset.",
    lesson:
      'In our pilot, an apparent slowing signal was mostly maternal ECG leaking into the 0.3–3 Hz band (a peak at about 1.33 Hz). It vanished once that was accounted for.',
    provenance: 'Labour-onset pilot, November 2026',
    origin: 'curated',
  },
  {
    id: 'soccermon-lag',
    title: 'How long does training fatigue last? A dose-by-lag map',
    domains: ['Physiology'],
    levels: ['UG', 'MSc'],
    difficulty: 'Intermediate',
    skills: ['R or Python', 'Regression'],
    kind: 'open',
    data: [
      {
        name: 'SoccerMon: two seasons of daily load and wellness from elite women footballers',
        url: 'https://zenodo.org/records/10033832',
        access: 'Open, CC BY 4.0 (subjective.zip, 0.7 MB)',
        verified: true,
      },
    ],
    question:
      'After a hard training day, for how many days are next-morning fatigue, soreness and readiness worse, and does a bigger dose do disproportionately more harm?',
    why: 'Healthy athletes give the reference curve against which delayed post-exertional malaise in ME/CFS and long COVID can be judged.',
    borrowed:
      'Distributed-lag non-linear models from environmental epidemiology, built for heatwaves and mortality.',
    hypothesis:
      'Harm peaks the next morning and fades within 4–5 days, with a roughly linear dose-response.',
    falsify: 'A peak at day 2 or later, or a threshold-like dose-response, in healthy athletes.',
    methods: [
      'Build a player-by-day table of session-RPE load and morning wellness.',
      'Fit a distributed-lag model over lags 1–10 days with player-month fixed effects.',
      'Use same-day and next-day load as negative controls: wellness is reported before training.',
      'Reweight for coaches lightening sessions for tired players (inverse-probability weights).',
    ],
    focus: {
      data: 'Missing load and zero load look the same in the files. Decide how to tell rest days from unreported days.',
      baseline: 'Show the simple next-day correlation between load and fatigue.',
      neg: "Future load must not predict today's wellness. Report how far it does.",
      sim: 'Simulate players with a known lag curve and coach feedback, and check the model recovers it.',
      main: 'Report the lag curve with confidence intervals for a typical and a hard training day.',
    },
    risks: [
      'Wellness scales are coarse (1–5).',
      'Load explains only a few percent of daily variation.',
    ],
    stretch:
      "Master's: test whether sensitivity rises with chronic load (Busso's model), and compare physical with psychological wellness items.",
    lesson:
      'In our analysis, ignoring the coach-feedback loop understated next-day harm on readiness by about 40%.',
    provenance: 'Post-exertional malaise project, Stage 1, November 2026',
    origin: 'curated',
  },
  {
    id: 'goldencheetah-ef',
    title: 'Heart rate per watt in the days after training',
    domains: ['Cardiopulmonary & Autonomic', 'Physiology'],
    levels: ['UG', 'MSc'],
    difficulty: 'Intermediate',
    skills: ['Python or R', 'Large-data wrangling', 'Regression'],
    kind: 'open',
    data: [
      {
        name: 'GoldenCheetah OpenData index tables (642,733 activities, 1,164 athletes)',
        url: 'https://osf.io/6hfpz/',
        access: 'Open, CC0 (use the INDEX folder)',
        verified: true,
      },
    ],
    question:
      'Does heart rate at a given power rise or fall in the days after a hard ride, and for how long?',
    why: 'Wearables increasingly infer internal load from heart rate. If heart rate per watt shifts with recent training, those estimates are biased on exactly the recovery days that matter.',
    borrowed: 'The lag-kernel method from training-fatigue research, applied to an objective cardiac outcome.',
    hypothesis:
      'Power per heartbeat rises after training (plasma-volume expansion) and decays over about a week.',
    falsify:
      'No change, or a fall, once ride intensity, duration, indoor riding and week-level training blocks are controlled.',
    methods: [
      'Compute daily training stress (TSS), handling activities without a power meter explicitly.',
      'Select steady endurance rides and compute normalised power divided by average heart rate.',
      'Fit lags 1–10 with athlete-month, then athlete-week, fixed effects.',
      'Use future training load as a negative control.',
    ],
    focus: {
      data: 'Remove impossible dates (years 0001 and 2080) and decide how to treat activities without power.',
      baseline: "Show the raw relationship between yesterday's load and today's efficiency.",
      neg: "Future load should not predict today's efficiency. Quantify how much it does.",
      sim: 'Simulate an athlete whose good days lead to more training, and show how that biases the estimate.',
      main: 'Compare month and week fixed-effects models and explain any difference.',
    },
    risks: [
      'Riders choose ride type and effort, which confounds the outcome.',
      'Heat and terrain change heart rate independently of fatigue.',
    ],
    stretch: "Master's: download a subset of raw ride files and measure within-ride cardiac drift.",
    lesson:
      'In our analysis the effect ran opposite to a fatigue marker (+0.13 SD the next day), and a failed negative control suggested part of it is reverse causation.',
    provenance: 'Post-exertional malaise project, Stage 1b, November 2026',
    origin: 'curated',
  },
  {
    id: 'mmash-hrv-noise',
    title: 'How noisy is a single morning HRV reading?',
    domains: ['Cardiopulmonary & Autonomic'],
    levels: ['UG', 'MSc'],
    difficulty: 'Introductory',
    skills: ['Python', 'Basic statistics'],
    kind: 'open',
    data: [
      {
        name: 'MMASH: about 24 hours of beat-to-beat data from 22 healthy young men',
        url: 'https://physionet.org/content/mmash/1.0.0/',
        access: 'Open, PhysioNet',
        verified: true,
      },
    ],
    question:
      'How much does one HRV reading (lnRMSSD) vary just because of recording length and timing, comparing 60-second readings with 5-minute readings?',
    why: 'Recovery apps make daily decisions from one morning reading. If measurement noise is large, most day-to-day changes are noise.',
    borrowed: 'Test–retest reliability methods from psychometrics.',
    hypothesis: '60-second readings vary about 1.5 times more than 5-minute readings.',
    falsify: 'Similar variability at both lengths, or variability dominated by slow overnight drift.',
    methods: [
      'Clean beat-to-beat intervals (0.3–2.0 s, at most 20% change between beats).',
      'Take the final period in bed before getting up.',
      'Compute lnRMSSD in consecutive 60-second and 300-second windows.',
      'Estimate noise as the SD across windows and as the SD of adjacent-window differences divided by √2.',
    ],
    focus: {
      data: 'Report how many windows fail the beat-coverage rule and why (device gaps).',
      baseline: "Reproduce the sample's mean lnRMSSD.",
      neg: 'Shuffle beat order within a window: RMSSD should change, mean heart rate should not.',
      sim: 'Simulate RR series with known RMSSD and check the cleaning and windowing recover it.',
      main: 'Compare noise for 60-second and 300-second readings with bootstrap confidence intervals.',
    },
    risks: [
      'Only about 15 usable participants.',
      'One night per person, so day-to-day biological variation cannot be measured.',
    ],
    stretch:
      "Master's: combine with a longitudinal HRV dataset to separate measurement noise from day-to-day biology.",
    lesson:
      'In our calibration, adjacent 5-minute readings differed by about 0.11–0.13 and 60-second readings by about 0.18 (lnRMSSD units).',
    provenance: 'Post-exertional malaise project, v3 calibration, November 2026',
    origin: 'curated',
  },
  {
    id: 'identifiability-sim',
    title: 'Can a fitness–fatigue model be recovered from daily data?',
    domains: ['Physiology'],
    levels: ['MSc', 'UG'],
    difficulty: 'Advanced',
    skills: ['Python', 'Optimisation', 'Simulation'],
    kind: 'sim',
    data: [
      {
        name: 'Simulation only (optional real-data check on SoccerMon)',
        url: 'https://zenodo.org/records/10033832',
        access: 'No data access needed for the core project',
        verified: true,
      },
    ],
    question:
      'When a mechanistic training-response model is fitted to noisy daily data, which parameters come back reliably and which are guesses?',
    why: 'Models of fatigue, overtraining and post-exertional malaise are fitted to individuals. If their parameters are not identifiable, the fitted numbers mean nothing.',
    borrowed: 'Parameter-recovery studies from systems biology and pharmacometrics.',
    hypothesis:
      'Delay and threshold are recoverable with a year of data; gain terms that trade off against each other are not.',
    falsify:
      'Good recovery of every parameter, or no recovery of delay and threshold, at realistic noise.',
    methods: [
      "Implement Banister's fitness–fatigue model plus a delayed, threshold-gated fatigue term.",
      'Simulate many people from known parameters at several noise levels and durations.',
      'Refit each person and compare true with recovered values (rank correlation, error).',
      'Check the optimiser: does each fit explain the data at least as well as the true parameters?',
    ],
    focus: {
      data: 'Choose load patterns that resemble real training or pacing.',
      baseline: 'Recover the four parameters of the classic Banister model from clean data.',
      neg: 'Fit a model with a delayed term to data simulated without one. No delay should appear.',
      sim: 'This project is the simulation: vary noise (R² 0.05 to 0.5) and duration (90 to 365 days).',
      main: 'Report which parameters pass a recovery threshold (for example ρ ≥ 0.6) under which conditions.',
    },
    risks: [
      'Optimiser failure is easy to mistake for non-identifiability.',
      'Results depend on the simulated parameter ranges.',
    ],
    stretch:
      "Master's: add measurement channels (HRV, a stand test, monthly handgrip) and test what each one buys.",
    lesson:
      'In our runs the full 11-parameter model was not identifiable. The crash delay and threshold were, and so was accumulated capacity loss once a monthly handgrip channel was added.',
    provenance: 'Post-exertional malaise project, Spec v0.3, November 2026',
    origin: 'curated',
  },
  {
    id: 'csd-protocol',
    title: 'Testing an early-warning detector before trusting it',
    domains: ['Cognitive Science & Computational Psychiatry', 'Physiology'],
    levels: ['MSc'],
    difficulty: 'Advanced',
    skills: ['Python', 'Simulation', 'Time series'],
    kind: 'sim',
    data: [
      {
        name: 'Simulation only',
        url: null,
        access: 'No data access needed',
        verified: false,
      },
    ],
    question:
      'Can rising autocorrelation and variance really warn of a crash, and how often do they raise false alarms when nothing is slowing down?',
    why: 'Early-warning claims are spreading in medicine and psychiatry, often without checking that a method finds a known effect and ignores a non-effect.',
    borrowed: 'Positive and negative controls from laboratory science, applied to time-series methods.',
    hypothesis:
      'Indicators detect real slowing only when compared as levels over long windows, after load effects are removed properly.',
    falsify:
      'Equal signals in models with and without slowing (false positives), or no signal when slowing is built in.',
    methods: [
      'Build two simulators: one where recovery slows as reserve erodes, one where it does not.',
      'Generate crash events and crash-free reference windows.',
      'Compare changes between nearby windows with levels over 21-day windows.',
      'Repeat with simple lag adjustment and with model-based adjustment.',
    ],
    focus: {
      data: 'Define crashes and reference windows before running anything.',
      baseline: 'Show the indicators rise in a textbook system approaching a tipping point.',
      neg: 'Run everything on the model without slowing. Any signal there is a false positive.',
      sim: 'Vary measurement noise and process-noise strength, and map detection power.',
      main: 'Report the excess over the negative control, with effect sizes and AUC.',
    },
    risks: [
      'Simulation choices drive the results.',
      'It is easy to tune the method to the simulation.',
    ],
    stretch: 'Apply the validated protocol to the n = 1 depression dataset or to real wearable data.',
    lesson:
      'In our runs a common protocol missed real slowing, and simple load adjustment produced false alarms. Only stand-test variability over 21 days survived a fitted negative control.',
    provenance: 'Post-exertional malaise project, oracle and fitted checks, November 2026',
    origin: 'curated',
  },
  {
    id: 'depression-n1',
    title: 'Early warnings before a depressive transition (n = 1)',
    domains: ['Cognitive Science & Computational Psychiatry'],
    levels: ['UG', 'MSc'],
    difficulty: 'Intermediate',
    skills: ['R or Python', 'Time series'],
    kind: 'open',
    data: [
      {
        name: 'Kossakowski et al. 2017: 1,478 diary measurements over 239 days from one person during antidepressant reduction',
        url: 'https://doi.org/10.5334/jopd.29',
        access: 'Open data paper, Journal of Open Psychology Data',
        verified: true,
      },
    ],
    question:
      "Did momentary mood become more autocorrelated and more variable before this person's depressive transition, and does that survive reasonable changes to the analysis?",
    why: 'Personal early warnings could time support before relapse, but single-case findings need careful replication before anyone relies on them.',
    borrowed: 'Critical slowing down from ecology and climate science.',
    hypothesis:
      'Rolling autocorrelation and variance of mood items rise in the weeks before the symptom shift.',
    falsify:
      'No rise, or a rise that depends on one particular window length, detrending choice or item.',
    methods: [
      'Fix the mood items and the transition date before analysis.',
      'Detrend, then compute rolling AR(1) and variance across several window lengths.',
      'Compare with surrogate series (shuffled or phase-randomised) as a negative control.',
      'Report robustness across items, windows and detrending choices.',
    ],
    focus: {
      data: 'Check sampling regularity: diary prompts are irregular and nights are missing.',
      baseline: "Reproduce the original paper's main indicator trend.",
      neg: 'Run the same pipeline on surrogate data with no dynamics and count how often it warns.',
      sim: 'Simulate an approach to a tipping point with the same sampling pattern and check detection.',
      main: 'Report how many analysis choices give a warning, not just the best one.',
    },
    risks: [
      'One person, so no generalisation.',
      'Medication changes are an obvious confounder.',
    ],
    stretch: "Master's: a full multiverse analysis across every reasonable analysis choice.",
    lesson:
      'From our work: rising variance alone can come from changing inputs such as boom-and-bust behaviour. Require autocorrelation and variance together.',
    provenance: 'Method transferred from the post-exertional malaise project',
    origin: 'curated',
  },
  {
    id: 'sleep-age',
    title: 'Does sleep recover more slowly from disturbance with age?',
    domains: ['Neuroscience'],
    levels: ['MSc', 'UG'],
    difficulty: 'Advanced',
    skills: ['Python (MNE)', 'Signal processing'],
    kind: 'open',
    data: [
      {
        name: 'Sleep-EDF Database Expanded (sleep cassette study, ages 25–101)',
        url: 'https://physionet.org/content/sleep-edfx/1.0.0/',
        access: 'Open, PhysioNet',
        verified: true,
      },
    ],
    question:
      'After a brief arousal, does slow-wave activity return more slowly in older adults, consistent with reduced resilience?',
    why: 'Ageing reduces deep sleep, but whether the sleep system also becomes less resilient to disturbance is less clear.',
    borrowed: 'Recovery rate after a perturbation, the basis of resilience measures in ecology.',
    hypothesis: 'The time for delta power to return to its pre-arousal level lengthens with age.',
    falsify:
      'No age relation once sleep-stage composition and the number of arousals are controlled.',
    methods: [
      'Compute 30-second delta power from the Fpz-Cz EEG channel.',
      'Identify brief shifts from N2/N3 to wake or N1 from the hypnograms.',
      'Fit a recovery time constant for delta power after each event.',
      "Relate each person's recovery time to age, adjusting for total N3 and event count.",
    ],
    focus: {
      data: 'Check channel quality and hypnogram alignment for every recording.',
      baseline: 'Reproduce the known decline of N3 sleep with age.',
      neg: 'Use random time points in stable sleep as fake events. No recovery curve should appear.',
      sim: 'Simulate delta power with known recovery times and check the fitting recovers them.',
      main: 'Report the age slope of recovery time with confidence intervals.',
    },
    risks: [
      'Arousal detection from 30-second hypnograms is coarse.',
      'Older participants have more events, which changes estimates.',
    ],
    stretch: "Master's: autocorrelation of delta power across the night as a second resilience measure.",
    lesson:
      'From our work: recovery measures need a fake-event negative control, because selecting windows around events can create curves by itself.',
    provenance: 'Method transferred from the post-exertional malaise project',
    origin: 'curated',
  },
  {
    id: 'gait-pd',
    title: "Stride-time fluctuations in Parkinson's disease",
    domains: ['Biomechanics & Motor Control', 'Neuroscience'],
    levels: ['UG', 'MSc'],
    difficulty: 'Intermediate',
    skills: ['Python', 'Time series'],
    kind: 'open',
    data: [
      {
        name: "Gait in Parkinson's Disease (force-sensor walking data, patients and controls)",
        url: 'https://physionet.org/content/gaitpdb/1.0.0/',
        access: 'Open, PhysioNet',
        verified: true,
      },
    ],
    question:
      "Do stride-to-stride fluctuations lose their long-range correlations in Parkinson's disease, and is the difference robust to walking speed and series length?",
    why: 'Fractal properties of gait have been proposed as markers of motor control and fall risk, but short series make the measure fragile.',
    borrowed: 'Detrended fluctuation analysis (DFA) from statistical physics.',
    hypothesis: "The DFA exponent α is lower in Parkinson's disease than in controls.",
    falsify:
      'No difference after adjusting for speed and stride count, or differences that also appear in shuffled surrogates.',
    methods: [
      'Detect heel strikes from total vertical ground reaction force.',
      'Build stride-interval series and remove turns and pauses.',
      'Compute DFA α for each walk.',
      'Compare groups, adjusting for walking speed and series length.',
    ],
    focus: {
      data: 'Inspect force traces for sensor dropouts before detecting strides.',
      baseline: 'Reproduce mean stride time and its coefficient of variation by group.',
      neg: 'Shuffle stride order: α should fall to about 0.5 for everyone.',
      sim: 'Simulate fractional Gaussian noise with known α at your series lengths and measure the bias.',
      main: 'Report the group difference in α with confidence intervals.',
    },
    risks: [
      'Series of a few hundred strides make α noisy.',
      'Medication state and disease severity vary between participants.',
    ],
    stretch:
      "Master's: compare DFA with sample entropy and test which separates groups better out of sample.",
    lesson:
      'From our work: check a method on simulated data with a known answer, at your real sample size, before using it on real data.',
    provenance: 'Rigour checklist from the post-exertional malaise project',
    origin: 'curated',
  },
  {
    id: 'fantasia-complexity',
    title: 'Does heart-rate complexity fall with age, or just variability?',
    domains: ['Cardiopulmonary & Autonomic'],
    levels: ['UG', 'MSc'],
    difficulty: 'Intermediate',
    skills: ['Python', 'Signal processing'],
    kind: 'open',
    data: [
      {
        name: 'Fantasia Database (20 young and 20 elderly adults, 120 minutes of ECG and respiration)',
        url: 'https://physionet.org/content/fantasia/1.0.0/',
        access: 'Open, PhysioNet',
        verified: true,
      },
    ],
    question:
      'Is the lower heart-rate complexity of older adults a genuine nonlinear change, or just lower variability and slower breathing?',
    why: 'Complexity measures are popular in ageing and disease research, but many differences disappear once simpler properties are matched.',
    borrowed: 'Surrogate-data testing from nonlinear physics.',
    hypothesis:
      'Sample entropy and DFA differ by age even against surrogates that preserve the power spectrum.',
    falsify:
      'Age differences that also appear in phase-randomised surrogates, which would mean they reflect the spectrum, not nonlinearity.',
    methods: [
      'Extract RR intervals and clean ectopic beats.',
      'Compute sample entropy, DFA and standard HRV measures.',
      'Generate phase-randomised surrogates for each series.',
      'Compare age effects in real and surrogate series, adjusting for breathing rate.',
    ],
    focus: {
      data: "Use the respiration channel to estimate each participant's breathing rate.",
      baseline: 'Reproduce the known lower HRV in older participants.',
      neg: 'The surrogates are the negative control for nonlinearity.',
      sim: 'Simulate series with known entropy and check the bias at 120-minute length.',
      main: 'Report the age effect beyond the surrogates, with confidence intervals.',
    },
    risks: [
      'Only 40 participants.',
      'Ectopic beats strongly affect entropy measures.',
    ],
    stretch:
      "Master's: test whether respiration explains the age difference using cross-spectral methods.",
    lesson:
      'From our work: check what a sophisticated measure adds over a simpler one before interpreting it.',
    provenance: 'Rigour checklist from the post-exertional malaise project',
    origin: 'curated',
  },
  {
    id: 'nhanes-fragmentation',
    title: 'Fragmented daily activity and insulin resistance',
    domains: ['Endocrinology & Metabolic'],
    levels: ['UG', 'MSc'],
    difficulty: 'Intermediate',
    skills: ['R', 'Survey statistics'],
    kind: 'open',
    data: [
      {
        name: 'NHANES 2011–2012 minute-level wrist accelerometry (PAXMIN_G; 2013–2014 is PAXMIN_H)',
        url: 'https://wwwn.cdc.gov/Nchs/Data/Nhanes/Public/2011/DataFiles/PAXMIN_G.htm',
        access: 'Open, US CDC (merge with fasting glucose and insulin files)',
        verified: true,
      },
    ],
    question:
      'Is the way activity is broken up across the day, many short bouts or fewer long ones, related to insulin resistance beyond total activity?',
    why: 'If the pattern of activity matters for metabolism independently of its volume, advice could change for people who cannot exercise much.',
    borrowed: 'Transition-probability (fragmentation) measures from survival analysis and network science.',
    hypothesis:
      'A higher active-to-rest transition probability is associated with higher HOMA-IR, adjusting for total activity, age, sex and BMI.',
    falsify:
      'No association after adjustment, or an equally strong association with a negative-control outcome.',
    methods: [
      'Apply wear-time rules and compute daily activity totals from the minute data.',
      'Compute active-to-rest transition probabilities.',
      'Merge with fasting glucose and insulin to compute HOMA-IR.',
      'Fit survey-weighted regressions with the agreed adjustments.',
    ],
    focus: {
      data: 'Apply wear-time rules and document how many participants are lost and why.',
      baseline: 'Reproduce the known association between total activity and HOMA-IR.',
      neg: 'Choose a negative-control outcome that activity fragmentation should not affect, and test it.',
      sim: 'Simulate minute data with known fragmentation and check the metric recovers it.',
      main: 'Report the adjusted association with survey-weighted confidence intervals.',
    },
    risks: [
      'Cross-sectional, so it cannot show cause.',
      'Survey weights and the fasting subsample are easy to get wrong.',
    ],
    stretch: "Master's: test whether the result replicates between the 2011–12 and 2013–14 cycles.",
    lesson:
      'From our work: name the main confounder in advance and choose the negative control before seeing results.',
    provenance: 'Rigour checklist from the post-exertional malaise project',
    origin: 'curated',
  },
  {
    id: 'metamex-timing',
    title: 'When do muscle genes respond after exercise?',
    domains: ['Genomics & Molecular Biology', 'Physiology'],
    levels: ['UG', 'MSc'],
    difficulty: 'Intermediate',
    skills: ['R', 'Meta-analysis'],
    kind: 'open',
    data: [
      {
        name: 'MetaMEx: meta-analysis of human skeletal-muscle exercise transcriptomes (66 public datasets)',
        url: 'https://www.metamex.eu/',
        access: 'Open web resource; underlying data in public GEO series',
        verified: true,
      },
    ],
    question:
      'Do immediate-early, inflammatory and structural gene groups peak at different times after one exercise bout, and does any group peak 24–72 hours later?',
    why: 'Responses that peak 24–72 hours after exercise match the timing of muscle soreness and post-exertional malaise. Knowing which molecular programmes are that slow points to candidate mechanisms.',
    borrowed: 'Lag-kernel (impulse-response) modelling from training-load research.',
    hypothesis:
      'Immediate-early genes peak within hours; inflammatory and repair programmes peak at 24–48 hours.',
    falsify:
      'No separation in timing between gene groups, or differences explained by which studies sampled which time points.',
    methods: [
      'Define the gene groups before looking at results.',
      'Extract effect sizes by post-exercise time point from MetaMEx or the underlying GEO studies.',
      'Fit simple time-course curves per gene group, with study as a random effect.',
      'Use housekeeping genes as a negative control.',
    ],
    focus: {
      data: 'Record which study contributes which time point. Time points do not come from the same people.',
      baseline: 'Reproduce a well-known early responder such as NR4A3.',
      neg: 'Housekeeping genes should show no time course.',
      sim: 'Simulate studies that sample different time points and show how that alone can create false patterns.',
      main: 'Report peak times per gene group with uncertainty.',
    },
    risks: [
      'Different studies, protocols and people contribute different time points.',
      'Few studies sample beyond 24 hours.',
    ],
    stretch: "Master's: compare acute responses in people with and without metabolic disease.",
    lesson:
      'From our work: never align or correlate measurements from different people as if they were one time series.',
    provenance: 'Lag-kernel method from the post-exertional malaise project',
    origin: 'curated',
  },
];

/**
 * Deduplicated list of all verified curated dataset links (checked 26 Nov 2026)
 * for server-side LLM draft grounding and client-side import verification.
 */
export const CURATED_PROJECT_STUDIO_ALLOWED_DATASETS: {
  name: string;
  url: string;
  access: string;
}[] = Array.from(
  new Map(
    CURATED_PROJECT_TEMPLATES.flatMap((t) => t.data)
      .filter((d): d is typeof d & { url: string } => Boolean(d.verified && d.url))
      .map((d) => [d.url, { name: d.name, url: d.url, access: d.access }])
  ).values()
);

export const CURATED_PROJECT_STUDIO_VERIFIED_URLS = new Set<string>(
  CURATED_PROJECT_STUDIO_ALLOWED_DATASETS.map((d) => d.url)
);

/**
 * Verbatim pilot lessons from reference-implementation.html viewMethod().
 */
export const PILOT_WORK_LESSONS: string[] = [
  "An apparent early-warning signal in uterine recordings was mostly the mother's ECG leaking into the frequency band. Check signals for contamination first.",
  'In training data, coaches lightening sessions for tired players hid about 40% of the real effect. Name the feedback loops in your data.',
  'Heart rate per watt went up, not down, after hard training. Heart-rate measures are not simple fatigue markers.',
  "An 11-parameter model fitted perfectly yet its parameters were meaningless. Test whether a model's parameters can be recovered before interpreting them.",
  'A common early-warning protocol missed real slowing and raised false alarms. Run the method on a model where you know the answer.',
];
