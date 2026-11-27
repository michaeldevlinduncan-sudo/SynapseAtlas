import type { AnalysisPlugin, ResearchDataset } from '../types/synapse';

/**
 * Deterministic physiological/neural waveform generator so curated datasets
 * share realistic cross-domain coupling (e.g., prefrontal theta-alpha coupling
 * with vagal HRV, cortisol awakening kinetics, and motor-unit recruitment).
 */
function buildSeries(fn: (t: number, i: number) => number, count = 48): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    out.push(Number(fn(t, i).toFixed(3)));
  }
  return out;
}

export const CURATED_DATASETS: ResearchDataset[] = [
  {
    id: 'satl-neuro-0142',
    accession: 'SATL-NEURO-0142',
    title: 'Prefrontal-Hippocampal 64-Channel EEG During Working Memory Load',
    summary:
      'High-density scalp EEG recordings acquired during parametric N-back cognitive load tasks paired with synchronized autonomic markers to map fronto-limbic theta synchronization.',
    primaryDomain: 'Neuroscience',
    linkedDomains: ['Cognitive & Computational Psychiatry', 'Cardiopulmonary & Autonomic'],
    format: 'BIDS',
    modality: '64-ch Scalp EEG (Theta Power)',
    unit: 'µV²/Hz',
    samplingRateHz: 512,
    subjectCount: 148,
    license: 'CC0-1.0',
    complianceStandard: 'Dual HIPAA/GDPR',
    provenance: 'synthetic-demo',
    accessTier: 'open',
    cohortGroupId: 'cohort-zurich-eeg-148',
    sha256: '4f8d2b1c9a0e7f6d5c4b3a2918273645a1b2c3d4e5f60718293a4b5c6d7e8f90',
    encryptedEnvelope: false,
    institution: 'Zurich Systems Neuroscience Consortium',
    authorName: 'Dr. Helena Lindqvist',
    ownerId: 'curated_repository',
    visibility: 'public',
    isCurated: true,
    channels: ['Fz-Theta', 'Cz-Alpha', 'Pz-Beta', 'Fp1-Gamma'],
    timeStepSec: 2.5,
    createdAtMs: 1761955200000,
    updatedAtMs: 1762819200000,
    sampleSeries: buildSeries(
      (t) => 14.2 + 6.4 * Math.sin(t * Math.PI * 2.2) + 2.1 * Math.cos(t * Math.PI * 5.8) + 1.8 * Math.exp(-Math.pow((t - 0.48) / 0.14, 2))
    ),
  },
  {
    id: 'satl-cardio-0208',
    accession: 'SATL-CARDIO-0208',
    title: 'Continuous Beat-to-Beat Vagal HRV & Baroreflex Sensitivity Cohort',
    summary:
      'Synchronized 3-lead ECG and continuous non-invasive finger arterial pressure recordings quantifying RMSSD vagal tone recovery following acute cognitive and postural stressors.',
    primaryDomain: 'Cardiopulmonary & Autonomic',
    linkedDomains: ['Physiology', 'Neuroscience', 'Endocrinology & Metabolic'],
    format: 'WFDB',
    modality: 'ECG R-R Interval RMSSD',
    unit: 'ms',
    samplingRateHz: 250,
    subjectCount: 312,
    license: 'CC-BY-4.0',
    complianceStandard: 'HIPAA Safe Harbor',
    provenance: 'synthetic-demo',
    accessTier: 'open',
    cohortGroupId: 'cohort-boston-hrv-312',
    sha256: '7c9e1a3b5d7f9012a4c6e8f0123456789abcdef0123456789abcdef012345678',
    encryptedEnvelope: false,
    institution: 'Boston Autonomic Physiology Lab',
    authorName: 'Dr. Marcus Vance',
    ownerId: 'curated_repository',
    visibility: 'public',
    isCurated: true,
    channels: ['ECG-II', 'ABP-Mean', 'RMSSD-Window', 'Resp-Phase'],
    timeStepSec: 2.5,
    createdAtMs: 1761609600000,
    updatedAtMs: 1762646400000,
    sampleSeries: buildSeries(
      (t) => 58.4 - 16.5 * Math.sin(t * Math.PI * 2.15 + 0.18) - 4.2 * Math.cos(t * Math.PI * 5.4) + 5.0 * t
    ),
  },
  {
    id: 'satl-phys-0089',
    accession: 'SATL-PHYS-0089',
    title: 'Skeletal Muscle Microvascular Oxygenation & Lactate Clearance Kinetics',
    summary:
      'Near-infrared spectroscopy (NIRS) tissue saturation index (TSI) and serial venous lactate profiling during graded ergometry across endurance-trained and sedentary adults.',
    primaryDomain: 'Physiology',
    linkedDomains: ['Cardiopulmonary & Autonomic', 'Biomechanics & Motor Control', 'Endocrinology & Metabolic'],
    format: 'EDF+',
    modality: 'NIRS Tissue Saturation Index',
    unit: '% TSI',
    samplingRateHz: 50,
    subjectCount: 94,
    license: 'CC-BY-4.0',
    complianceStandard: 'GDPR Pseudonymized',
    provenance: 'synthetic-demo',
    accessTier: 'open',
    cohortGroupId: 'cohort-copenhagen-nirs-94',
    sha256: '9a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b',
    encryptedEnvelope: false,
    institution: 'Copenhagen Exercise Physiology Institute',
    authorName: 'Prof. Soren Kjeldsen',
    ownerId: 'curated_repository',
    visibility: 'public',
    isCurated: true,
    channels: ['VL-TSI', 'O2Hb', 'HHb', 'VO2-Breath'],
    timeStepSec: 2.5,
    createdAtMs: 1761264000000,
    updatedAtMs: 1762387200000,
    sampleSeries: buildSeries(
      (t) => 71.5 - 24.0 * Math.exp(-Math.pow((t - 0.52) / 0.22, 2)) + 3.4 * Math.sin(t * Math.PI * 4.0)
    ),
  },
  {
    id: 'satl-neuro-0311',
    accession: 'SATL-NEURO-0311',
    title: 'Multi-Unit Cortical Spike Trains & Local Field Potentials in Motor Planning',
    summary:
      'Neuropixels extracellular recordings from primary motor and premotor cortex during delayed center-out reach tasks, standardized in Neurodata Without Borders (NWB 2.6).',
    primaryDomain: 'Neuroscience',
    linkedDomains: ['Biomechanics & Motor Control', 'Physiology'],
    format: 'NWB',
    modality: 'Multi-Unit Firing Rate',
    unit: 'spikes/s',
    samplingRateHz: 30000,
    subjectCount: 42,
    license: 'CC0-1.0',
    complianceStandard: 'Dual HIPAA/GDPR',
    provenance: 'synthetic-demo',
    accessTier: 'open',
    cohortGroupId: 'cohort-seattle-nwb-42',
    sha256: '1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f',
    encryptedEnvelope: false,
    institution: 'Seattle Neural Dynamics Initiative',
    authorName: 'Dr. Priya Nair',
    ownerId: 'curated_repository',
    visibility: 'public',
    isCurated: true,
    channels: ['M1-Layer5', 'PMd-Pop', 'LFP-Beta', 'Velocity-X'],
    timeStepSec: 2.5,
    createdAtMs: 1761091200000,
    updatedAtMs: 1762214400000,
    sampleSeries: buildSeries(
      (t) => 22.0 + 38.0 * Math.exp(-Math.pow((t - 0.44) / 0.12, 2)) + 12.0 * Math.exp(-Math.pow((t - 0.72) / 0.1, 2)) + 2.2 * Math.sin(t * Math.PI * 8)
    ),
  },
  {
    id: 'satl-endo-0174',
    accession: 'SATL-ENDO-0174',
    title: 'HPA-Axis Salivary Cortisol & Continuous Interstitial Glucose Coupling',
    summary:
      'High-frequency ultradian cortisol immunoassays co-registered with continuous interstitial glucose (CGM) telemetry under standardized circadian phase-shift protocols.',
    primaryDomain: 'Endocrinology & Metabolic',
    linkedDomains: ['Physiology', 'Cardiopulmonary & Autonomic', 'Cognitive & Computational Psychiatry'],
    format: 'CSV-FAIR',
    modality: 'Salivary Free Cortisol',
    unit: 'nmol/L',
    samplingRateHz: 0.05,
    subjectCount: 215,
    license: 'ODC-BY',
    complianceStandard: 'HIPAA Safe Harbor',
    provenance: 'synthetic-demo',
    accessTier: 'open',
    cohortGroupId: 'cohort-leiden-hpa-215',
    sha256: '5b4a3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e6f5a4b',
    encryptedEnvelope: true,
    institution: 'Leiden Neuroendocrinology Biobank',
    authorName: 'Dr. Clara van der Berg',
    ownerId: 'curated_repository',
    visibility: 'public',
    isCurated: true,
    channels: ['Cortisol-Free', 'CGM-mmolL', 'ACTH-Pulse', 'CoreTemp-C'],
    timeStepSec: 2.5,
    createdAtMs: 1760745600000,
    updatedAtMs: 1762041600000,
    sampleSeries: buildSeries(
      (t) => 6.8 + 14.5 * Math.exp(-Math.pow((t - 0.32) / 0.18, 2)) + 4.1 * Math.sin(t * Math.PI * 2.4)
    ),
  },
  {
    id: 'satl-biomech-0115',
    accession: 'SATL-BIOMECH-0115',
    title: '3D Optical Gait Kinematics, Dual Force-Plate GRF & High-Density sEMG',
    summary:
      'Full-body 42-marker optical motion capture synchronized with dual embedded force plates and 16-channel lower-limb surface electromyography during perturbed treadmill walking.',
    primaryDomain: 'Biomechanics & Motor Control',
    linkedDomains: ['Neuroscience', 'Physiology'],
    format: 'C3D',
    modality: 'Vertical Ground Reaction Force',
    unit: 'N/kg',
    samplingRateHz: 1000,
    subjectCount: 126,
    license: 'CC-BY-4.0',
    complianceStandard: 'GDPR Pseudonymized',
    provenance: 'synthetic-demo',
    accessTier: 'open',
    cohortGroupId: 'cohort-delft-gait-126',
    sha256: '3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d',
    encryptedEnvelope: false,
    institution: 'Delft Neuromechanics Collective',
    authorName: 'Dr. Tomas Lindholm',
    ownerId: 'curated_repository',
    visibility: 'public',
    isCurated: true,
    channels: ['GRF-Z-Left', 'GRF-Z-Right', 'Soleus-sEMG', 'Knee-Flex-Deg'],
    timeStepSec: 2.5,
    createdAtMs: 1760486400000,
    updatedAtMs: 1761868800000,
    sampleSeries: buildSeries(
      (t) => 9.8 + 3.6 * Math.sin(t * Math.PI * 6.0) + 1.9 * Math.sin(t * Math.PI * 12.0 - 0.6)
    ),
  },
  {
    id: 'satl-genom-0402',
    accession: 'SATL-GENOM-0402',
    title: 'Single-Nucleus Transcriptomic Circadian Expression in Human Peripheral Monocytes',
    summary:
      'Longitudinal RNA-seq expression trajectories of core molecular clock genes (ARNTL, PER2, NR1D1) sampled across 48-hour constant routine protocols alongside melatonin dim-light onset.',
    primaryDomain: 'Genomics & Molecular Biology',
    linkedDomains: ['Endocrinology & Metabolic', 'Physiology', 'Neuroscience'],
    format: 'CSV-FAIR',
    modality: 'ARNTL/BMAL1 Normalized Expression',
    unit: 'log2 CPM',
    samplingRateHz: 0.01,
    subjectCount: 86,
    license: 'CC0-1.0',
    complianceStandard: 'Dual HIPAA/GDPR',
    provenance: 'synthetic-demo',
    accessTier: 'controlled',
    cohortGroupId: 'cohort-basel-rna-86',
    sha256: '8d7e6f5a4b3c2d1e0f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b9c8d7e',
    encryptedEnvelope: true,
    institution: 'Basel Systems Genomics Atlas',
    authorName: 'Dr. Kenji Takahashi',
    ownerId: 'curated_repository',
    visibility: 'public',
    isCurated: true,
    channels: ['ARNTL-log2', 'PER2-log2', 'NR1D1-log2', 'IL6-Transcript'],
    timeStepSec: 2.5,
    createdAtMs: 1760140800000,
    updatedAtMs: 1761696000000,
    sampleSeries: buildSeries(
      (t) => 7.4 + 2.9 * Math.cos(t * Math.PI * 2.0 - 0.4) + 0.6 * Math.sin(t * Math.PI * 4.0)
    ),
  },
  {
    id: 'satl-psych-0263',
    accession: 'SATL-PSYCH-0263',
    title: 'Pupillometry & Reward Prediction Error fMRI-EEG in Adaptive Decision Making',
    summary:
      'Simultaneous 3T BOLD fMRI, 32-ch EEG, and binocular infrared pupillometry during volatile reinforcement learning to quantify noradrenergic locus coeruleus gain modulation.',
    primaryDomain: 'Cognitive & Computational Psychiatry',
    linkedDomains: ['Neuroscience', 'Cardiopulmonary & Autonomic'],
    format: 'BIDS',
    modality: 'Pupil Dilation Response',
    unit: 'mm Δ',
    samplingRateHz: 120,
    subjectCount: 192,
    license: 'CC-BY-4.0',
    complianceStandard: 'Dual HIPAA/GDPR',
    provenance: 'synthetic-demo',
    accessTier: 'open',
    cohortGroupId: 'cohort-london-pupil-192',
    sha256: '2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f2a3b',
    encryptedEnvelope: false,
    institution: 'London Computational Psychiatry Unit',
    authorName: 'Dr. Amara Okafor',
    ownerId: 'curated_repository',
    visibility: 'public',
    isCurated: true,
    channels: ['Pupil-Left-mm', 'ACC-BOLD', 'FRN-uV', 'RPE-Model'],
    timeStepSec: 2.5,
    createdAtMs: 1759881600000,
    updatedAtMs: 1761523200000,
    sampleSeries: buildSeries(
      (t) => 3.8 + 1.45 * Math.sin(t * Math.PI * 2.25 + 0.1) + 0.55 * Math.exp(-Math.pow((t - 0.49) / 0.11, 2))
    ),
  },
  {
    id: 'satl-phys-0319',
    accession: 'SATL-PHYS-0319',
    title: 'Whole-Night Polysomnography & Slow-Wave Glymphatic CSF Flow Coupling',
    summary:
      'Multi-modal sleep physiology recordings integrating 19-channel EEG, EOG, chin EMG, pulse oximetry, and phase-contrast CSF inflow indices across NREM stages N1–N3 and REM.',
    primaryDomain: 'Physiology',
    linkedDomains: ['Neuroscience', 'Cardiopulmonary & Autonomic'],
    format: 'EDF+',
    modality: 'Slow-Wave Delta Envelope',
    unit: 'µV',
    samplingRateHz: 256,
    subjectCount: 274,
    license: 'CC0-1.0',
    complianceStandard: 'HIPAA Safe Harbor',
    provenance: 'synthetic-demo',
    accessTier: 'open',
    cohortGroupId: 'cohort-stanford-psg-274',
    sha256: '6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f',
    encryptedEnvelope: false,
    institution: 'Stanford Circadian & Sleep Commons',
    authorName: 'Dr. Rachel Chen',
    ownerId: 'curated_repository',
    visibility: 'public',
    isCurated: true,
    channels: ['C3-M2-Delta', 'SpO2-%', 'CSF-Flow-cm/s', 'HR-bpm'],
    timeStepSec: 2.5,
    createdAtMs: 1759622400000,
    updatedAtMs: 1761264000000,
    sampleSeries: buildSeries(
      (t) => 42.0 + 28.0 * Math.pow(Math.sin(t * Math.PI * 1.5), 2) + 6.5 * Math.cos(t * Math.PI * 6.0)
    ),
  },
  {
    id: 'satl-cardio-0417',
    accession: 'SATL-CARDIO-0417',
    title: 'High-Resolution Respiratory Sinus Arrhythmia & Chemoreflex Ventilatory Loop',
    summary:
      'Pneumotachograph airflow, end-tidal CO2 capnography, and lead-II ECG under controlled hypercapnic and hypoxic rebreathing trials to parameterize brainstem ventilatory gain.',
    primaryDomain: 'Cardiopulmonary & Autonomic',
    linkedDomains: ['Physiology', 'Neuroscience'],
    format: 'WFDB',
    modality: 'Minute Ventilation VE',
    unit: 'L/min',
    samplingRateHz: 200,
    subjectCount: 164,
    license: 'MIT-Data',
    complianceStandard: 'Dual HIPAA/GDPR',
    provenance: 'synthetic-demo',
    accessTier: 'open',
    cohortGroupId: 'cohort-oxford-resp-164',
    sha256: '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0',
    encryptedEnvelope: false,
    institution: 'Oxford Cardiorespiratory Physiology Group',
    authorName: 'Dr. Alistair Graham',
    ownerId: 'curated_repository',
    visibility: 'public',
    isCurated: true,
    channels: ['VE-Lmin', 'EtCO2-mmHg', 'SpO2', 'HR-Instant'],
    timeStepSec: 2.5,
    createdAtMs: 1759363200000,
    updatedAtMs: 1761004800000,
    sampleSeries: buildSeries(
      (t) => 8.2 + 9.4 * Math.pow(t, 1.4) + 1.8 * Math.sin(t * Math.PI * 7.0)
    ),
  },
  {
    id: 'satl-neuro-0504',
    accession: 'SATL-NEURO-0504',
    title: 'Two-Photon Calcium Imaging of Somatosensory Barrel Cortex Layer 2/3',
    summary:
      'GCaMP8m fluorescence ΔF/F₀ traces across 412 segmented cortical neurons during whisker deflection stimuli, packaged with stimulus timestamps in NWB format.',
    primaryDomain: 'Neuroscience',
    linkedDomains: ['Genomics & Molecular Biology', 'Physiology'],
    format: 'NWB',
    modality: 'Population Mean ΔF/F₀',
    unit: 'ΔF/F₀',
    samplingRateHz: 30,
    subjectCount: 28,
    license: 'CC0-1.0',
    complianceStandard: 'GDPR Pseudonymized',
    provenance: 'synthetic-demo',
    accessTier: 'open',
    cohortGroupId: 'cohort-munich-2p-28',
    sha256: 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90',
    encryptedEnvelope: false,
    institution: 'Munich Optical Neurophysiology Center',
    authorName: 'Dr. Lukas Weber',
    ownerId: 'curated_repository',
    visibility: 'public',
    isCurated: true,
    channels: ['ROI-Pop-Mean', 'L23-Pyr', 'VIP-Interneuron', 'Whisker-Angle'],
    timeStepSec: 2.5,
    createdAtMs: 1759104000000,
    updatedAtMs: 1760745600000,
    sampleSeries: buildSeries(
      (t) => 0.14 + 0.85 * Math.exp(-Math.pow((t - 0.25) / 0.06, 2)) + 0.62 * Math.exp(-Math.pow((t - 0.64) / 0.08, 2)) + 0.09 * Math.sin(t * Math.PI * 9)
    ),
  },
  {
    id: 'satl-biomech-0388',
    accession: 'SATL-BIOMECH-0388',
    title: 'Closed-Loop Wrist Exoskeleton Torque & Corticomuscular Coherence',
    summary:
      'Synchronized 6-DOF wrist torque telemetry, inertial kinematics, and 32-channel sensorimotor EEG quantifying beta-band corticomuscular coherence during compliant force tracking.',
    primaryDomain: 'Biomechanics & Motor Control',
    linkedDomains: ['Neuroscience', 'Physiology'],
    format: 'C3D',
    modality: 'Wrist Flexion Torque',
    unit: 'N·m',
    samplingRateHz: 500,
    subjectCount: 74,
    license: 'CC-BY-4.0',
    complianceStandard: 'Dual HIPAA/GDPR',
    provenance: 'synthetic-demo',
    accessTier: 'open',
    cohortGroupId: 'cohort-eth-wrist-74',
    sha256: 'f1e2d3c4b5a69788796a5b4c3d2e1f00112233445566778899aabbccddeeff00',
    encryptedEnvelope: false,
    institution: 'ETH Zurich Rehabilitation Engineering Lab',
    authorName: 'Prof. Nadia Rossi',
    ownerId: 'curated_repository',
    visibility: 'public',
    isCurated: true,
    channels: ['Torque-Nm', 'Flexor-EMG', 'C3-Beta-Coh', 'Angle-Rad'],
    timeStepSec: 2.5,
    createdAtMs: 1758758400000,
    updatedAtMs: 1760486400000,
    sampleSeries: buildSeries(
      (t) => 4.5 + 3.2 * Math.sin(t * Math.PI * 3.0) + 0.9 * Math.cos(t * Math.PI * 10.0)
    ),
  },
  {
    id: 'satl-genom-0529',
    accession: 'SATL-GENOM-0529',
    title: 'Epigenetic Methylation & Proteomic Inflammatory Cytokine Cross-Cohort',
    summary:
      'Paired PBMC DNA methylation beta-values and Olink high-sensitivity plasma cytokine panels (IL-6, TNF-α, CRP) linked with longitudinal autonomic HRV resilience scores.',
    primaryDomain: 'Genomics & Molecular Biology',
    linkedDomains: ['Cardiopulmonary & Autonomic', 'Endocrinology & Metabolic', 'Cognitive & Computational Psychiatry'],
    format: 'CSV-FAIR',
    modality: 'Plasma IL-6 Concentration',
    unit: 'pg/mL',
    samplingRateHz: 0.02,
    subjectCount: 410,
    license: 'ODC-BY',
    complianceStandard: 'Dual HIPAA/GDPR',
    provenance: 'synthetic-demo',
    accessTier: 'controlled',
    cohortGroupId: 'cohort-nordic-omics-410',
    sha256: 'c0ffee1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
    encryptedEnvelope: true,
    institution: 'Nordic Multi-Omics Biobank Network',
    authorName: 'Dr. Ingrid Solberg',
    ownerId: 'curated_repository',
    visibility: 'public',
    isCurated: true,
    channels: ['IL6-pg/mL', 'TNFa-pg/mL', 'CRP-mg/L', 'Methyl-Score'],
    timeStepSec: 2.5,
    createdAtMs: 1758499200000,
    updatedAtMs: 1760227200000,
    sampleSeries: buildSeries(
      (t) => 1.85 + 2.4 * Math.exp(-Math.pow((t - 0.56) / 0.24, 2)) + 0.32 * Math.sin(t * Math.PI * 3.5)
    ),
  },
  {
    id: 'satl-endo-0491',
    accession: 'SATL-ENDO-0491',
    title: 'Postprandial Insulin-Incretin Dynamics & Resting Metabolic Rate Indirect Calorimetry',
    summary:
      'Mixed-meal tolerance test insulin, GLP-1, and respiratory exchange ratio (RER) curves from ventilated-hood indirect calorimetry across insulin-sensitive and pre-diabetic cohorts.',
    primaryDomain: 'Endocrinology & Metabolic',
    linkedDomains: ['Physiology', 'Genomics & Molecular Biology'],
    format: 'CSV-FAIR',
    modality: 'Plasma Insulin Response',
    unit: 'pmol/L',
    samplingRateHz: 0.03,
    subjectCount: 184,
    license: 'CC-BY-4.0',
    complianceStandard: 'HIPAA Safe Harbor',
    provenance: 'synthetic-demo',
    accessTier: 'open',
    cohortGroupId: 'cohort-toronto-metab-184',
    sha256: 'deadbeef00112233445566778899aabbccddeeff00112233445566778899aabb',
    encryptedEnvelope: false,
    institution: 'Toronto Metabolic Systems Consortium',
    authorName: 'Dr. David Alvarez',
    ownerId: 'curated_repository',
    visibility: 'public',
    isCurated: true,
    channels: ['Insulin-pmolL', 'GLP1-pmolL', 'RER-Ratio', 'Glucose-mmolL'],
    timeStepSec: 2.5,
    createdAtMs: 1758153600000,
    updatedAtMs: 1759968000000,
    sampleSeries: buildSeries(
      (t) => 48.0 + 260.0 * Math.exp(-Math.pow((t - 0.36) / 0.16, 2)) + 65.0 * Math.exp(-Math.pow((t - 0.65) / 0.2, 2))
    ),
  },
];

export const BUILTIN_PLUGINS: AnalysisPlugin[] = [
  {
    id: 'builtin-zscore',
    name: 'Z-Score Cross-Domain Standardizer',
    description:
      'Centers any physiological or neural time-series to zero mean and unit variance so heterogeneous units (µV, ms, nmol/L) can be directly coupled.',
    targetFormat: 'ALL',
    version: '1.2.0',
    authorId: 'curated_repository',
    authorName: 'SynapseAtlas Core',
    visibility: 'public',
    createdAtMs: 1760000000000,
    updatedAtMs: 1760000000000,
    isBuiltIn: true,
    code: `function transform(series, meta) {
  const n = series.length;
  const mean = series.reduce((a, b) => a + b, 0) / n;
  const variance = series.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / n;
  const std = Math.sqrt(variance) || 1;
  const output = series.map((v) => Number(((v - mean) / std).toFixed(4)));
  return {
    transformed: output,
    metrics: {
      mean: Number(mean.toFixed(3)),
      stdDev: Number(std.toFixed(3)),
      peakZ: Number(Math.max(...output.map(Math.abs)).toFixed(3)),
      samples: n
    },
    notes: 'Standardized ' + meta.accession + ' (' + meta.unit + ') to dimensionless z-scores.'
  };
}`,
  },
  {
    id: 'builtin-smoothing',
    name: '5-Point Savitzky-Golay Envelope Filter',
    description:
      'Applies a quadratic 5-point polynomial smoothing kernel to suppress high-frequency movement or EMG artifacts while preserving physiological peak amplitudes.',
    targetFormat: 'EDF+',
    version: '1.0.4',
    authorId: 'curated_repository',
    authorName: 'SynapseAtlas Core',
    visibility: 'public',
    createdAtMs: 1760100000000,
    updatedAtMs: 1760100000000,
    isBuiltIn: true,
    code: `function transform(series, meta) {
  const weights = [-3, 12, 17, 12, -3];
  const norm = 35;
  const output = series.map((val, idx) => {
    if (idx < 2 || idx > series.length - 3) return Number(val.toFixed(4));
    let acc = 0;
    for (let k = -2; k <= 2; k++) {
      acc += series[idx + k] * weights[k + 2];
    }
    return Number((acc / norm).toFixed(4));
  });
  const residualRms = Math.sqrt(
    series.reduce((sum, v, i) => sum + Math.pow(v - output[i], 2), 0) / series.length
  );
  return {
    transformed: output,
    metrics: {
      residualRms: Number(residualRms.toFixed(4)),
      kernelWidth: 5,
      samplingRateHz: meta.samplingRateHz
    },
    notes: 'Applied 5-point Savitzky-Golay filter to ' + meta.modality + '.'
  };
}`,
  },
  {
    id: 'builtin-peak-detector',
    name: 'Adaptive Threshold Event & Peak Detector',
    description:
      'Identifies local physiological extrema exceeding 1.15 standard deviations above baseline and returns an impulse indicator trace alongside event counts.',
    targetFormat: 'NWB',
    version: '1.1.0',
    authorId: 'curated_repository',
    authorName: 'SynapseAtlas Core',
    visibility: 'public',
    createdAtMs: 1760200000000,
    updatedAtMs: 1760200000000,
    isBuiltIn: true,
    code: `function transform(series, meta) {
  const mean = series.reduce((a, b) => a + b, 0) / series.length;
  const std = Math.sqrt(series.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / series.length) || 1;
  const threshold = mean + 1.15 * std;
  let peaks = 0;
  const output = series.map((v, i) => {
    const isLocalMax =
      i > 0 && i < series.length - 1 && v >= series[i - 1] && v >= series[i + 1] && v >= threshold;
    if (isLocalMax) peaks++;
    return isLocalMax ? Number(v.toFixed(3)) : Number(mean.toFixed(3));
  });
  return {
    transformed: output,
    metrics: {
      detectedPeaks: peaks,
      thresholdValue: Number(threshold.toFixed(3)),
      baselineMean: Number(mean.toFixed(3))
    },
    notes: 'Detected ' + peaks + ' supra-threshold physiological events in ' + meta.accession + '.'
  };
}`,
  },
  {
    id: 'builtin-derivative',
    name: 'First-Order Kinetics Derivative (dX/dt)',
    description:
      'Computes discrete temporal rate-of-change across consecutive samples to quantify rapid neuro-autonomic or hormonal onset slopes.',
    targetFormat: 'WFDB',
    version: '1.0.1',
    authorId: 'curated_repository',
    authorName: 'SynapseAtlas Core',
    visibility: 'public',
    createdAtMs: 1760300000000,
    updatedAtMs: 1760300000000,
    isBuiltIn: true,
    code: `function transform(series, meta) {
  const dt = meta.timeStepSec || 2.5;
  const output = series.map((v, i) => {
    if (i === 0) return 0;
    return Number(((v - series[i - 1]) / dt).toFixed(4));
  });
  const maxSlope = Math.max(...output);
  const minSlope = Math.min(...output);
  return {
    transformed: output,
    metrics: {
      maxOnsetSlope: Number(maxSlope.toFixed(4)),
      maxDecaySlope: Number(minSlope.toFixed(4)),
      deltaTSec: dt
    },
    notes: 'Computed first-order rate of change (' + meta.unit + '/s) for ' + meta.accession + '.'
  };
}`,
  },
];
