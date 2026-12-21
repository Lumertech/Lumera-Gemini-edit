export type UserRole = 'doctor' | 'receptionist' | 'polyclinic_admin' | 'CLINIC_ADMIN' | 'super_admin' | 'patient';
export type UserStatus = 'active' | 'invited' | 'disabled';

export interface AppUser {
  id: string;
  tenantId?: string;
  email: string;
  name: string;
  role: UserRole;
  status: UserStatus;
  phone: string;
  lastLogin: string | null;
  createdAt: string;
  clinicName?: string;
  avatarUrl?: string;
  whatsappVerified?: boolean;
  hprId?: string;
  hfrId?: string;
  hprLabel?: string;
  hfrLabel?: string;
  registryIdsPlaceholder?: boolean;
  abdmMode?: 'stub' | 'sandbox';
  onboardingCompleted?: boolean;
  specialty?: string;
  packId?: string;
  roleHome?: 'admin' | 'app' | 'portal' | 'login';
  homeView?: string;
  practiceType?: 'individual' | 'polyclinic';
  /** Tenant slug from the session. Routing uses this, not a client-supplied id. */
  workspaceSlug?: string;
  isDemoWorkspace?: boolean;
  gstin?: string;
  upiId?: string;
  /** Patient logins only. False until WhatsApp OTP binds users.patient_id. */
  chartLinked?: boolean;
}

export interface TenantLetterhead {
  clinicName: string;
  address: string;
  city?: string;
  phone?: string;
  email?: string;
  gstin: string;
  upiId: string;
  sealText: string;
  signatureUrl: string;
  tagline?: string;
  footerDisclaimer?: string;
  website?: string;
  regId?: string;
  whatsappNumber?: string;
}

export interface Tenant {
  id: string;
  name: string;
  specialty: string;
  country: string;
  timezone: string;
  phone: string;
  trialEndsAt: string;
  aiScribeMinutesLimit: number;
  aiScribeMinutesUsed: number;
  activeStatus: boolean;
  hfrId: string;
  wabaId?: string;
  phoneNumberId?: string;
  /** WABA display name only. Access tokens and token expiry stay on the server. */
  metaWabaName?: string;
  metaQualityRating?: 'GREEN' | 'YELLOW' | 'RED' | 'UNKNOWN';
  metaOnboardingStatus?: 'connected' | 'pending' | 'disconnected';
  createdAt: string;
  updatedAt: string;
}

export interface MetaTemplateComponent {
  type: 'HEADER' | 'BODY' | 'FOOTER' | 'BUTTONS';
  format?: 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'VIDEO';
  text?: string;
  example?: {
    header_text?: string[];
    body_text?: string[][];
  };
  buttons?: Array<{
    type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER';
    text: string;
    url?: string;
    phone_number?: string;
  }>;
}

export interface MetaWhatsAppTemplate {
  id: string;
  tenantId: string;
  tenantName?: string;
  wabaId: string;
  name: string;
  category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
  language: string;
  status: 'APPROVED' | 'PENDING' | 'REJECTED' | 'PAUSED';
  components: MetaTemplateComponent[];
  metaTemplateId?: string;
  rejectionReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DhisTransactionSummary {
  id: string;
  tenantId: string;
  claimsCount: number;
  claimsThreshold: number;
  monthYear: string;
  status: string;
  createdAt: string;
}

export type PolyclinicSpecialty = 
  | 'General Medicine'
  | 'Cardiology'
  | 'Pediatrics'
  | 'Veterinary'
  | 'Homeopathy'
  | 'Dermatology'
  | 'Orthopedics'
  | 'Physiotherapy & Rehabilitation'
  | 'Gynecology'
  | 'ENT'
  | 'Neurology'
  | 'Ophthalmology'
  | 'Dental Surgery'
  | 'Psychiatry & Mental Health'
  | 'Wellness & Spas'
  | 'Consulting';

export interface Doctor {
  id: string;
  userId?: string | null;
  name: string;
  qualification: string;
  regNumber: string;
  specialty: PolyclinicSpecialty;
  experienceYears: number;
  consultationFee: number;
  opdRoom: string;
  availableDays: string[];
  opdTiming: string;
  avatarUrl?: string;
  bio?: string;
  hprId?: string;
  hprLabel?: string;
  phone: string;
  email: string;
  active: boolean;
  signatureUrl?: string;
  slotDurationMinutes?: number;
  rxTemplate?: 'classic' | 'compact' | 'detailed';
  practitionerId?: string;
}

export interface Patient {
  id: string;
  uhid: string; // Unique Healthcare ID (e.g. LUM-2026-0042)
  name: string;
  age: number;
  dateOfBirth?: string;
  /** Empty for a person. Dog and cat select the veterinary immunization chart. */
  species?: '' | 'human' | 'dog' | 'cat' | 'other' | string;
  breed?: string;
  /** Veterinary owner. Same value as the existing emergency / guardian contact. */
  ownerName?: string;
  relationshipToHolder?:
    | 'Self'
    | 'Pet'
    | 'Child'
    | 'Spouse / Partner'
    | 'Parent'
    | 'Family Member'
    | 'Friend / Caregiver'
    | string;
  primaryContactName?: string;
  createNewMember?: boolean;
  gender: 'Male' | 'Female' | 'Other';
  phone: string;
  email?: string;
  bloodGroup: string;
  allergies: string[];
  chronicConditions: string[];
  emergencyContact: string;
  address?: string;
  lastVisit?: string;
  avatar?: string;
  abhaNumber?: string;
  abhaAddress?: string;
  kycStatus?: 'LINKED_SANDBOX' | 'PENDING' | 'FAILED';
  hfrId?: string;
  hfrLabel?: string;
  /** ISO timestamp when ABHA was first attached. Empty until an NHA sandbox link. */
  abhaLinkedAt?: string;
  /** Present on patient detail / ABHA-link responses only. Never invented on the simple path. */
  consentArtefacts?: AbdmConsentArtefact[];
  vitals?: Vitals;
}

/** Demo / local-stub ABHA is LINKED_SANDBOX — not government-registry KYC. */
export function isAbhaLinked(patient: { kycStatus?: string; abhaNumber?: string }): boolean {
  // #47 chrome helper — leave desk-flag semantics to #44.
  return patient.kycStatus === 'VERIFIED' || patient.kycStatus === 'LINKED_SANDBOX' || Boolean(patient.abhaNumber);
}

/** NHA sandbox consent artefact persisted for the ABDM path only. */
export interface AbdmConsentArtefact {
  id?: string;
  tenantId?: string;
  patientId?: string;
  consentId: string;
  consentIdLabel?: string;
  status?: 'GRANTED' | 'REVOKED' | 'DENIED' | string;
  hiTypes?: string[];
  dateRange?: { from?: string; to?: string };
  requesterName?: string;
  purpose?: string;
  grantedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Vitals {
  bloodPressureSystolic?: number;
  bloodPressureDiastolic?: number;
  heartRate?: number;
  temperature?: number; // in Fahrenheit
  spO2?: number; // percentage
  respiratoryRate?: number;
  weightKg?: number;
  heightCm?: number;
  bmi?: number;
  bloodSugarRandom?: number;
  recordedAt: string;
  recordedBy?: string;
}

export interface MedicineItem {
  id: string;
  drugName: string;
  composition: string;
  dosage: string; // e.g. "500 mg", "10 mg"
  form: 'Tablet' | 'Capsule' | 'Syrup' | 'Injection' | 'Ointment' | 'Drops' | 'Inhaler';
  frequency: '1-0-1' | '1-0-0' | '0-0-1' | '1-1-1' | '1-1-0' | '0-1-0' | 'SOS' | 'Once a week';
  timing: 'After Food' | 'Before Food' | 'With Food' | 'At Bedtime' | 'Empty Stomach';
  durationDays: number;
  instructions?: string;
}

export interface LabTestItem {
  id: string;
  testName: string;
  category: 'Hematology' | 'Biochemistry' | 'Radiology' | 'Pathology' | 'Microbiology';
  urgent?: boolean;
  notes?: string;
  price?: number;
}

export interface PrescribedExercise {
  id: string;
  exerciseName: string;
  targetArea: 'Spine & Neck' | 'Shoulder & Arm' | 'Lower Back & Core' | 'Hip & Knee' | 'Ankle & Foot' | 'Full Body & Balance';
  sets: number;
  reps: number;
  holdSeconds: number;
  frequency: '1x Daily' | '2x Daily' | '3x Daily' | 'Alternate Days' | 'As Needed';
  resistanceBand?: 'None' | 'Yellow (Light)' | 'Red (Medium)' | 'Green (Heavy)' | 'Blue (Extra Heavy)' | 'Black (Special)';
  instructions: string;
  precautions?: string;
}

export interface PhysiotherapyProcedure {
  id: string;
  name: string; // e.g. "Trigger Point Dry Needling", "Interferential Therapy (IFT)", "Joint Mobilization (Maitland Grade III)", "Cupping Therapy"
  type: 'Dry Needling' | 'Electrotherapy & Modality' | 'Manual Therapy' | 'Taping & Cupping' | 'Traction & Decompression';
  targetArea: string; // e.g. "Right Upper Trapezius & Levator Scapulae", "L4-L5 Paraspinal", "Left Glenohumeral Joint"
  parameters?: string; // e.g. "4 Needles, 0.25x40mm, Piston technique", "IFT 4-pole, 100Hz Sweep, 15 mins", "Grade III Maitland, 3 sets x 30s"
  durationMinutes: number;
  patientTolerance: 'Well Tolerated' | 'Mild Discomfort' | 'Post-Needling Soreness Expected';
}

export interface PhysiotherapyAssessment {
  vasPainScore: number; // 0-10
  painType: 'Aching' | 'Burning' | 'Sharp / Shooting' | 'Dull / Throbbing' | 'Radiating / Neural';
  painAggravatingFactors?: string;
  painRelievingFactors?: string;
  jointRomFindings: Array<{
    joint: string;
    movement: string;
    degrees: string; // e.g. "Abduction: 80° (Restricted)", "Flexion: 120°"
    endFeel: 'Normal' | 'Empty / Painful' | 'Capsular / Firm' | 'Bone-to-bone' | 'Spastic';
  }>;
  muscleStrengthMmt: Array<{
    muscleGroup: string;
    grade: '0/5 (No contraction)' | '1/5 (Trace)' | '2/5 (Poor)' | '3/5 (Fair - Anti-gravity)' | '4/5 (Good)' | '5/5 (Normal)';
  }>;
  gaitAndPosture: string;
  specialOrthopedicTests: Array<{
    testName: string;
    result: 'Positive (+)' | 'Negative (-)' | 'Equivocal';
    notes?: string;
  }>;
  functionalGoals: string[];
}

export interface DermatologyAssessment {
  fitzpatrickSkinType: 'Type I' | 'Type II' | 'Type III' | 'Type IV' | 'Type V' | 'Type VI';
  lesionType?: string[]; // e.g. "Erythematous Papules", "Comedones", "Plaques with Silvery Scale"
  distribution: string; // e.g. "Malar area of face", "Extensor surfaces of elbows & knees"
  inClinicProceduresPerformed?: Array<{
    procedureName: string;
    area: string;
    notes: string;
  }>;
  sunProtectionAdvice: string;
  itchSeverityNrs?: number; // 0-10 pruritus scale
  topicalSteroidMisuseHistory?: boolean;
  priorTopicalsUsed?: string;
  atopyOrContactTriggers?: string[];
}

export interface CardiologyAssessment {
  nyhaFunctionalClass: 'Class I' | 'Class II' | 'Class III' | 'Class IV';
  targetBloodPressure: string;
  targetRestingHeartRate: string;
  ecgSummary?: string;
  echoFindings?: string;
  dailySodiumLimitGrams: number;
  dailyFluidLimitMl?: number;
  cardiacRehabGuidance?: string[];
  chestPainPattern?: 'None' | 'Typical Angina' | 'Atypical Chest Pain' | 'Non-Cardiac' | 'Dyspnea Equivalent';
  cadRiskFactors?: string[];
  pastCardiacInterventions?: string;
  antithromboticRegimen?: string;
}

export interface PediatricAssessment {
  childWeightKg?: number;
  childHeightCm?: number;
  headCircumferenceCm?: number;
  muacCm?: number;
  weightPercentileForAge?: string;
  heightPercentileForAge?: string;
  developmentalMilestones: 'Age Appropriate' | 'Mild Delay' | 'Needs Evaluation';
  immunizationsDue?: string[];
  feedingAdvice?: string;
  calculatedDosageBasis?: string; // e.g. "Paracetamol 15 mg/kg = 180 mg per dose"
  informant?: 'Mother' | 'Father' | 'Both Parents' | 'Grandparent / Caregiver';
  birthMode?: 'Term NVD' | 'Term LSCS' | 'Preterm (<37w) NVD' | 'Preterm (<37w) LSCS' | 'Instrumental';
  birthWeightKg?: number;
  neonatalHistory?: string;
  feedingPattern?: 'Exclusive Breastfeeding (0-6m)' | 'Breastfeeding + Complementary (IYCF)' | 'Formula / Mixed Feeding' | 'Family Pot Balanced Diet' | 'Picky / Inadequate Intake';
  imnciDangerSigns?: string[];
}

export interface OrthopedicAssessment {
  affectedJointLimb: string;
  weightBearingStatus: 'Full Weight Bearing (FWB)' | 'Partial Weight Bearing (PWB)' | 'Non-Weight Bearing (NWB)' | 'Touch Down Weight Bearing';
  splintOrBraceApplied?: string;
  xrayFindingsSummary?: string;
  inClinicInfiltration?: string;
  mechanismOfOnset?: 'Degenerative / Age-related' | 'Fall at Home' | 'Road Traffic Accident (RTA)' | 'Sports / Gym Injury' | 'Postural / Ergonomic';
  painCharacter?: 'Mechanical (Activity-related)' | 'Inflammatory (Morning Stiffness >30m)' | 'Radicular / Neuropathic' | 'Rest / Night Pain';
  distalNeurovascularStatus?: string;
  indianAdlSquatCrossLeg?: 'Unrestricted' | 'Painful Squatting / Indian Toilet' | 'Unable to Squat / Sit Cross-Legged';
}

export interface OphthalmologyAssessment {
  visualAcuityOD: string; // e.g. "6/6", "6/9"
  visualAcuityOS: string;
  refractionOD: { sphere: string; cyl: string; axis: string; add: string };
  refractionOS: { sphere: string; cyl: string; axis: string; add: string };
  pupillaryDistanceMm: number;
  iopOD: number; // mmHg
  iopOS: number;
  anteriorSegment: string;
  fundusExam: {
    cupToDiscRatioOD: string;
    cupToDiscRatioOS: string;
    retinaFindings: string;
  };
}

export interface DentalToothCondition {
  condition: 'Healthy' | 'Caries' | 'Restored' | 'Root Canal' | 'Missing' | 'Crown' | 'Extraction Needed';
  notes?: string;
}

export interface DentalAssessment {
  teethStatus: Record<number, DentalToothCondition>;
  periodontalStatus: 'Healthy' | 'Gingivitis' | 'Moderate Periodontitis' | 'Severe Bone Loss';
  plaqueCalculusIndex?: 'Low' | 'Moderate' | 'Heavy';
  plannedProcedures: Array<{
    toothNumber?: number;
    procedure: string;
    estimatedCost: number;
    status: 'Planned' | 'In Progress' | 'Completed';
  }>;
  oralTobaccoHabit?: 'None' | 'Gutkha / Khaini / Pan Masala' | 'Betel Quid (Paan)' | 'Smoking' | 'Combined';
  mouthOpeningMm?: number;
  medicalDentalPrecautions?: string[];
}

export interface GynecologyAssessment {
  clinicalMode?: 'Antenatal / Obstetric' | 'Gynaecology & Menstrual' | 'Fertility & PCOS' | 'Postnatal / Menopause';
  lmpDate: string;
  calculatedEdd: string;
  correctedUsgEdd?: string;
  gestationalAgeWeeks: number;
  gestationalAgeDays: number;
  trimester: '1st Trimester' | '2nd Trimester' | '3rd Trimester' | 'Postpartum';
  gravidaPara: { g: number; p: number; l: number; a: number };
  ectopicCount?: number;
  previousDeliveryMode?: 'Nulliparous' | 'NVD (Normal Vaginal)' | 'Previous 1 LSCS' | 'Previous >=2 LSCS' | 'Instrumental (Vacuum/Forceps)';
  lastChildBirthYear?: string;
  fundalHeightCm?: number;
  fetalHeartRateBpm?: number;
  presentation?: 'Cephalic / Vertex' | 'Breech' | 'Transverse' | 'Unstable' | 'Not Applicable (Early / Non-ANC)';
  liquorAdequacy?: 'Adequate' | 'Borderline (AFI 5-8)' | 'Oligohydramnios (AFI <5)' | 'Polyhydramnios';
  quickeningPresent?: boolean;
  pedalEdema?: 'Absent' | 'Mild (+)' | 'Moderate (++)' | 'Generalized / Facial';
  urineAlbuminSugar?: string;
  maternalHemoglobinGdl?: number;
  maternalBloodGroupRh?: string;
  tshMiuL?: number;
  dipsiOgtt2HrMgDl?: number;
  tdVaccineStatus?: 'Not Started' | 'Td-1 Given' | 'Td-2 / Booster Complete' | 'Tdap Given (27-36w)';
  ifaCalciumStarted?: boolean;
  pcpndtFormFLogged?: boolean;
  highRiskFactors?: string[];
  antenatalChecklist?: Array<{ item: string; completed: boolean; dueDate?: string }>;
  // Gynaecology, Menstrual, PCOS & Preventive Screening
  menarcheAge?: number;
  cycleRegularity?: 'Regular (26-32d)' | 'Oligomenorrhea (>35d)' | 'Polymenorrhea (<21d)' | 'Irregular / AUB' | 'Amenorrhea' | 'Postmenopausal';
  cycleIntervalDays?: number;
  flowDurationDays?: number;
  menstrualFlowVolume?: 'Moderate / Normal' | 'Heavy (Menorrhagia / Clots)' | 'Scanty (Hypomenorrhea)' | 'Spotting';
  dysmenorrheaSeverity?: 'None' | 'Mild' | 'Moderate' | 'Severe (Secondary)';
  intermenstrualOrPostcoitalBleeding?: 'None' | 'Intermenstrual (IMB)' | 'Postcoital (PCB)' | 'Both';
  contraceptionMethod?: 'None' | 'Barrier' | 'Cu-IUCD (380A / 375)' | 'LNG-IUS (Mirena)' | 'COCPs' | 'Chhaya (Centchroman)' | 'Antara (Inj. MPA)' | 'Tubal Ligation';
  maritalObstetricNotes?: string;
  pcosPhenotypeFlags?: string[];
  cervicalScreeningPapVia?: string;
  hpvVaccineStatus?: 'Unvaccinated' | 'Dose 1 Given' | 'Completed (Cervavac / Gardasil)';
  breastExamSummary?: string;
  pelvicSpeculumSummary?: string;
  pelvicUsgSummary?: string;
  chaperonePresent?: boolean;
  // Advanced ANC Biometry, Doppler & NST
  estimatedFetalWeightGrams?: number;
  cervicalLengthMm?: number;
  placentalLocalization?: 'Fundal / Anterior' | 'Fundal / Posterior' | 'Low Lying (Grade I/II)' | 'Placenta Previa (Major)';
  nstBppStatus?: 'Not Done' | 'Reactive NST' | 'Non-Reactive — Repeat/BPP' | 'BPP 8/8 Reassuring';
  // FIGO PALM-COEIN AUB & Syndromic Care
  aubPalmCoeinClass?:
    | 'Not Applicable'
    | 'AUB-P (Polyp)'
    | 'AUB-A (Adenomyosis)'
    | 'AUB-L (Leiomyoma / Fibroid)'
    | 'AUB-M (Malignancy / Hyperplasia)'
    | 'AUB-C (Coagulopathy)'
    | 'AUB-O (Ovulatory)'
    | 'AUB-E (Endometrial)'
    | 'AUB-I (Iatrogenic)';
  vaginalDischargeSyndromic?: string;
  // Fertility, Ovulation Induction & Follicular Monitoring
  fertilityCycleDay?: number;
  ovulationInductionProtocol?:
    | 'Natural Cycle'
    | 'Letrozole 2.5 mg (CD2-6)'
    | 'Letrozole 5 mg (CD2-6)'
    | 'Clomiphene Citrate (CD2-6)'
    | 'Gonadotropin (rFSH / hMG)'
    | 'IUI / IVF Prep';
  rightOvaryFollicleMm?: string;
  leftOvaryFollicleMm?: string;
  endometrialThicknessMm?: number;
  endometrialPattern?: 'Trilaminar (Grade A)' | 'Isoechoic (Grade B)' | 'Homogeneous';
  amhNgMl?: number;
  tubalPatencyStatus?: string;
  partnerSemenSummary?: string;
  ovulationTriggerPlan?: string;
  // Postnatal / Lactation & Perimenopause / Menopause
  postnatalOrMenopauseFocus?: 'Postnatal / Lactation (42d)' | 'Perimenopause / Menopause';
  postpartumDays?: number;
  lochiaAndScarStatus?: string;
  lactationLatchStatus?:
    | 'Exclusive BF — Good Latch'
    | 'Latch Support Needed'
    | 'Mixed / Top Feed'
    | 'Lactation Suppressed';
  epdsPostnatalMood?: 'Normal (EPDS <10)' | 'Borderline (10-12) — Counsel' | 'High Risk (>=13) — Refer';
  vasomotorSeverity?: 'None' | 'Mild' | 'Moderate' | 'Severe Hot Flushes / Night Sweats';
  dexaTScoreSummary?: string;
}

export interface EntAssessment {
  primarySite: 'Ear / Otology' | 'Nose & PNS' | 'Throat & Larynx' | 'Head, Neck & Vertigo';
  otoscopyRight: string;
  otoscopyLeft: string;
  tuningForkRinneWeber?: string;
  anteriorRhinoscopyDns?: string;
  oropharynxTonsilGrade?: 'Grade I' | 'Grade II' | 'Grade III' | 'Grade IV' | 'Post-Tonsillectomy';
  oralMucosaSubmucousCheck?: string;
  audiometryOrEndoscopyNotes?: string;
  vertigoDixHallpike?: string;
}

export interface NeurologyAssessment {
  symptomCategory: 'Headache / Migraine' | 'Seizure / Epilepsy' | 'Stroke / TIA' | 'Neuropathy / Spine' | 'Movement / Memory';
  onsetCourse: 'Hyperacute (<6h)' | 'Acute (Days)' | 'Subacute (Weeks)' | 'Chronic / Episodic';
  higherMentalAndSpeech?: string;
  cranialNervesSummary?: string;
  motorSensorySummary?: string;
  gaitAndCerebellar?: string;
  episodeFrequencyTriggers?: string;
  neuroimagingEegSummary?: string;
}

export interface VeterinaryAssessment {
  clinicalMode?:
    | 'Preventive & Vaccination'
    | 'Tick-Fever & Internal Med'
    | 'Dermatology, Ear & Dental'
    | 'Surgery, Spay/Neuter & Bite';
  species?: 'Dog' | 'Cat' | 'Bird' | 'Rabbit' | 'Other' | string;
  breed?: string;
  sexNeuterStatus?: 'Intact Male' | 'Neutered Male' | 'Intact Female' | 'Spayed Female';
  bodyWeightKg?: number;
  bodyConditionScore?: number;
  rectalTempF?: number;
  heartRateBpm?: number;
  respRateMin?: number;
  mucousMembrane?: 'Pink & Moist' | 'Pale / Anemic' | 'Icteric' | 'Congested / Brick Red' | 'Cyanotic';
  crtSeconds?: string;
  hydrationStatus?: string;
  microchipId?: string;
  ownerName?: string;
  // Mode 1: Preventive & Vaccination
  antiRabiesStatus?: string;
  antiRabiesCertNo?: string;
  coreVaccineStatus?: string;
  dewormingProductAndDose?: string;
  ectoparasiteProphylaxis?: string;
  dietaryRegimen?: string;
  // Mode 2: Tick-Fever & Internal Med
  vectorSnap4DxStatus?:
    | 'Not Tested'
    | 'Negative'
    | 'Ehrlichia +'
    | 'Babesia +'
    | 'Anaplasma +'
    | 'Mixed Hemoprotozoa +';
  parvoDistemperRapid?: string;
  plateletCountLakhs?: number;
  pcvPercent?: number;
  fluidTherapyPlan?: string;
  toxinExposureCheck?: string;
  // Mode 3: Dermatology, Ear & Dental
  pruritusScore0to10?: number;
  lesionDistribution?: string;
  skinScrapingCytology?: string;
  otoscopyFindings?: string;
  dentalTartarGrade?:
    | 'Grade 0 (Clean)'
    | 'Grade 1 (Mild)'
    | 'Grade 2 (Moderate)'
    | 'Grade 3-4 (Severe Periodontal)';
  // Mode 4: Surgery, Spay/Neuter & Bite
  asaRiskGrade?: 'ASA I' | 'ASA II' | 'ASA III' | 'ASA IV-E';
  procedurePlanned?: string;
  anesthesiaAnalgesiaProtocol?: string;
  eCollarAndSutureDate?: string;
  biteQuarantineStatus?:
    | 'Not Applicable'
    | 'Day 0 Bite Reported — 10d Observation'
    | 'Day 5 Healthy'
    | 'Day 10 Cleared';
}

export interface HomeopathyAssessment {
  clinicalMode?:
    | 'Constitutional & Chronic Case'
    | 'Acute & Seasonal Prescribing'
    | 'Follow-Up & Second Prescription'
    | 'Mother Tincture, Biochemic & Dispensing';
  // Mode 1: Constitutional & Chronic Case (Organon §83-104 / NCH / CCRH)
  thermalReaction?: 'Chilly' | 'Hot' | 'Ambithermal' | 'Chilly yet wants open air';
  predominantMiasm?:
    | 'Psora'
    | 'Sycosis'
    | 'Syphilis'
    | 'Tubercular (Pseudo-Psora)'
    | 'Psoro-Sycotic'
    | 'Trimiasmatic';
  susceptibilityLevel?: 'High (Sensitive)' | 'Moderate' | 'Low / Sluggish Reaction';
  constitutionTemperament?: string;
  mentalGenerals?: string;
  physicalGenerals?: string;
  desiresAndAversions?: string;
  sleepAndDreams?: string;
  perspirationAndThirst?: string;
  repertorySystem?:
    | "Kent's Repertory"
    | 'Synthesis / RadarOpus'
    | "Boenninghausen's Therapeutic Pocket Book"
    | "Boger's BTPB"
    | "Murphy's Clinical Repertory";
  repertorialRubrics?: string[];
  totalityAndSimillimum?: string;
  // Mode 2: Acute & Seasonal Prescribing (Boenninghausen L-S-M-C)
  ailmentsFromCausation?: string;
  locationAndSensation?: string;
  modalitiesAggravation?: string;
  modalitiesAmelioration?: string;
  concomitantSymptoms?: string;
  allopathicRedFlagTriage?: string;
  // Mode 3: Follow-Up & Second Prescription (Kent's 12 Observations & Hering's Law)
  kentObservation?:
    | 'Not Applicable (First Visit)'
    | 'Obs. 3 — Brief Homoeopathic Aggravation then Amelioration (Good)'
    | 'Obs. 4 — Steady Recovery without Aggravation (Ideal)'
    | 'Obs. 7 — Full Time Amelioration of Symptoms without Cure (Palliation)'
    | 'Obs. 8 — Oversensitive / Proving Every Remedy'
    | "Obs. 11 — Old Symptoms Observed to Reappear (Hering's Law)"
    | 'No Change — Re-evaluate Totality / Block';
  heringsLawDirection?:
    | 'Above Downwards & Within Outwards (Curative)'
    | 'Mental & Sleep Generals Improved First'
    | 'Stationary — Wait & Watch'
    | 'Superficial Palliation Only — Check Miasmatic Block';
  secondPrescriptionAction?:
    | 'First Constitutional Prescription'
    | 'Wait & Watch — Sac Lac (Placebo)'
    | 'Repeat Same Remedy & Potency'
    | 'Step Up Potency (e.g. 200C -> 1M)'
    | '50-Millesimal LM Plus-Method Next Cup'
    | 'Intercurrent Nosode / Anti-Miasmatic'
    | 'Change Remedy / Antidote';
  remedyRelationshipNote?: string;
  // Mode 4: Mother Tincture, Biochemic & HPI Dispensing
  selectedSimillimum?: string;
  potencyAndScale?:
    | '30C (Centesimal)'
    | '200C (Centesimal)'
    | '1M (1000C)'
    | '10M'
    | '0/1 (LM1 — 50-Millesimal)'
    | '0/2 (LM2 — 50-Millesimal)'
    | '0/3 (LM3 — 50-Millesimal)'
    | 'Q (Mother Tincture — HPI)'
    | '6X (Biochemic Trituration)'
    | '12X (Biochemic Trituration)';
  dispensingVehicle?:
    | 'Cane Sugar Globules #30 (1 Dram)'
    | 'Cane Sugar Globules #40 (2 Dram)'
    | 'Sac Lac Powder Packets (Doses + Placebo)'
    | '50-Millesimal Succussion Bottle (100 mL)'
    | 'Mother Tincture Dropper (30 mL Sealed HPI)'
    | 'Biochemic Trituration Tablets (25 g)';
  repetitionSchedule?: string;
  adjuvantMotherTinctureOrBiochemic?: string;
  dietaryAntidotePrecautions?: string[];
}

export interface SpecialtyHistoryData {
  specialty: PolyclinicSpecialty | string;
  symptomDuration?: string;
  onsetPattern?: string;
  selectedSymptoms?: string[];
  comorbidities?: string[];
  personalSocialHabits?: string[];
  medicationComplianceOtc?: string[];
  indiaClinicalFlags?: string[];
  familyAndConsanguinityHistory?: string;
  menstrualOrDevelopmentalNotes?: string;
}

export interface LabResultParam {
  param: string;
  value: number | string;
  unit: string;
  normalRange: string;
  status: 'Normal' | 'Low' | 'High' | 'Critical';
  trendDelta?: string;
}

export interface LabReportRecord {
  id: string;
  patientId: string;
  uhid: string;
  patientName: string;
  date: string;
  labName: string;
  category: 'Metabolic & Diabetes' | 'Renal & Electrolytes' | 'Complete Blood Count' | 'Lipid Profile' | 'Thyroid' | 'Cardiac Biomarkers';
  results: LabResultParam[];
  egfrMlMin?: number;
  renalDoseAlerts?: string[];
  doctorInterpretation?: string;
}

export interface RehabPackageSession {
  sessionNumber: number;
  date: string;
  therapistName: string;
  vasScore: number;
  romDegreeSnapshot?: number;
  proceduresDone: string[];
  notes: string;
}

export interface TherapyPackage {
  id: string;
  patientId: string;
  uhid: string;
  patientName: string;
  packageName: string;
  department: PolyclinicSpecialty;
  totalSessions: number;
  completedSessions: number;
  cost: number;
  paidAmount: number;
  status: 'Active' | 'Completed' | 'Paused';
  startDate: string;
  sessionsLog: RehabPackageSession[];
}

export interface PharmacyBatchItem {
  id: string;
  drugName: string;
  composition: string;
  batchNumber: string;
  expiryDate: string;
  daysToExpiry: number;
  currentStock: number;
  reorderLevel: number;
  unitPrice: number;
  mrp: number;
  status: 'Normal' | 'Near Expiry' | 'Expired' | 'Low Stock';
}

export interface SoapNote {
  id: string;
  patientId: string;
  uhid: string;
  doctorId: string;
  date: string;
  specialty?: PolyclinicSpecialty;
  subjective: {
    chiefComplaints: string[];
    historyOfPresentIllness: string;
    pastMedicalHistory?: string;
    reviewOfSystems?: string;
  };
  objective: {
    vitals: Vitals;
    physicalExamination: string;
    clinicalFindings: string[];
  };
  assessment: {
    primaryDiagnosis: string;
    icd10Code: string;
    differentialDiagnoses: string[];
    riskLevel: 'Low' | 'Moderate' | 'High' | 'Emergency';
  };
  plan: {
    medicines: MedicineItem[];
    labTests: LabTestItem[];
    lifestyleAdvice: string[];
    redFlags: string[];
    followUpDays: number;
    followUpDate: string;
  };
  // Specialty extensions
  physiotherapyAssessment?: PhysiotherapyAssessment;
  performedTherapies?: PhysiotherapyProcedure[];
  prescribedExercises?: PrescribedExercise[];
  cardiologyAssessment?: CardiologyAssessment;
  dermatologyAssessment?: DermatologyAssessment;
  pediatricAssessment?: PediatricAssessment;
  veterinaryAssessment?: VeterinaryAssessment;
  homeopathyAssessment?: HomeopathyAssessment;
  orthopedicAssessment?: OrthopedicAssessment;
  ophthalmologyAssessment?: OphthalmologyAssessment;
  dentalAssessment?: DentalAssessment;
  gynecologyAssessment?: GynecologyAssessment;
  entAssessment?: EntAssessment;
  neurologyAssessment?: NeurologyAssessment;
  specialtyHistory?: SpecialtyHistoryData;
  transcriptSummary?: string;
  ambientRecordingDurationSec?: number;
}

export interface Prescription {
  id: string;
  rxNumber: string; // e.g. RX-2026-8891
  patientId: string;
  patientName: string;
  patientAge: number;
  patientGender: string;
  patientPhone: string;
  patientUhid: string;
  doctorId: string;
  doctorName: string;
  doctorSpecialty: string;
  doctorRegNumber: string;
  date: string;
  vitals?: Vitals;
  chiefComplaints: string[];
  diagnosis: string;
  icd10Code?: string;
  medicines: MedicineItem[];
  labTests: LabTestItem[];
  advice: string[];
  dietInstructions?: string;
  followUpDate: string;
  followUpDays?: number | null;
  followUpTimeSlot?: string;
  followUpAppointmentId?: string;
  followUpBookingRef?: string;
  historyOfPresentIllness?: string;
  pastMedicalHistory?: string;
  reviewOfSystems?: string;
  physicalExamination?: string;
  clinicalFindings?: string[];
  differentialDiagnoses?: string[];
  riskLevel?: 'Low' | 'Moderate' | 'High' | 'Emergency' | null;
  redFlags?: string[];
  aiSource?: string;
  aiGeneratedAt?: string;
  transcriptHash?: string;
  transcriptSummary?: string;
  ambientRecordingDurationSec?: number;
  reviewedBy?: string;
  aiAcknowledged?: boolean;
  pendingAiFields?: string[];
  clinicName: string;
  clinicAddress: string;
  clinicPhone: string;
  qrVerificationUrl?: string;
  whatsappSentStatus?: 'unsent' | 'queued' | 'delivered' | 'read';
  
  // Dynamic specialty modules
  specialtyType?: PolyclinicSpecialty;
  physiotherapyAssessment?: PhysiotherapyAssessment;
  performedTherapies?: PhysiotherapyProcedure[];
  prescribedExercises?: PrescribedExercise[];
  cardiologyAssessment?: CardiologyAssessment;
  dermatologyAssessment?: DermatologyAssessment;
  pediatricAssessment?: PediatricAssessment;
  veterinaryAssessment?: VeterinaryAssessment;
  homeopathyAssessment?: HomeopathyAssessment;
  orthopedicAssessment?: OrthopedicAssessment;
  ophthalmologyAssessment?: OphthalmologyAssessment;
  dentalAssessment?: DentalAssessment;
  gynecologyAssessment?: GynecologyAssessment;
  entAssessment?: EntAssessment;
  neurologyAssessment?: NeurologyAssessment;
  specialtyHistory?: SpecialtyHistoryData;
}

export interface Appointment {
  id: string;
  tokenNumber: number;
  patientId: string;
  patientName: string;
  patientPhone: string;
  uhid: string;
  doctorId: string;
  doctorName: string;
  specialty: PolyclinicSpecialty;
  date: string; // YYYY-MM-DD
  timeSlot: string; // e.g. "10:30 AM"
  type: 'New Consultation' | 'Follow-up' | 'Report Review' | 'Emergency';
  status: 'Waiting' | 'In Consultation' | 'Triage / Vitals' | 'Completed' | 'Cancelled' | 'No-Show';
  source: 'Walk-in' | 'WhatsApp Bot' | 'Online Portal' | 'Call Desk';
  consultationFee: number;
  isPaid: boolean;
  /** ISO instant the visit was created. Walk-in stamps use this, not timeSlot. */
  createdAt?: string;
  vitals?: Vitals;
  age?: number;
  gender?: 'Male' | 'Female' | 'Other';
  abhaAddress?: string;
  abhaNumber?: string;
}

export interface BillItem {
  id: string;
  description: string;
  category: 'Consultation' | 'Pharmacy' | 'Lab' | 'Procedure' | 'Nursing' | 'Package';
  hsnSacCode?: string;
  quantity: number;
  unitPrice: number;
  gstPercent?: number;
  total: number;
  /** Set when the line comes from clinic stock. Saving the bill decrements it. */
  inventoryItemId?: string;
  inventoryBatchId?: string;
  /** Already taken off stock by a vaccine record. */
  administrationId?: string;
}

export interface InvoiceItem {
  id: string;
  description: string;
  category: 'Consultation' | 'Pharmacy' | 'Lab' | 'Procedure' | 'Nursing' | 'Package';
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface Invoice {
  id: string;
  invoiceNumber: string; // e.g. INV-2026-1082
  patientId: string;
  patientName: string;
  patientPhone: string;
  patientUhid: string;
  date: string;
  items: InvoiceItem[];
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  paidAmount: number;
  paymentStatus: 'Paid' | 'Partially Paid' | 'Unpaid';
  paymentMode?: 'UPI / QR' | 'Razorpay' | 'Cash' | 'Card' | 'Insurance';
  paymentRef?: string;
  gstin?: string;
  upiId?: string;
  payLink?: string;
  issuedBy: string;
  consultingDoctorId?: string;
  consultingDoctorName?: string;
}

export interface WhatsAppMessage {
  id: string;
  patientPhone: string;
  patientName: string;
  direction: 'inbound' | 'outbound';
  timestamp: string;
  content: string;
  templateName?: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  mediaUrl?: string;
  language?: string;
}

export interface WhatsAppTemplate {
  id: string;
  name: string;
  category: 'APPOINTMENT_REMINDER' | 'PRESCRIPTION_DELIVERY' | 'INVOICE_PAY_LINK' | 'FOLLOWUP_CHECK' | 'LAB_READY';
  language: string;
  headerText?: string;
  bodyText: string;
  footerText?: string;
  buttons?: { type: 'URL' | 'QUICK_REPLY'; text: string; payload?: string }[];
  status: 'APPROVED' | 'PENDING';
}

export interface ClinicSettings {
  name: string;
  tagline: string;
  address: string;
  city: string;
  phone: string;
  email: string;
  website?: string;
  gstin: string;
  regId: string;
  upiId: string;
  whatsappNumber: string;
  headerBgColor: string;
  accentColor: string;
  showLogo: boolean;
  showQrCode: boolean;
  sealText: string;
  footerDisclaimer: string;
  signatureUrl?: string;
}

export interface SafetyCheckResult {
  hasHighRiskAlert: boolean;
  alerts: {
    type: 'INTERACTION' | 'ALLERGY' | 'CONTRAINDICATION' | 'DOSAGE_WARNING' | 'PREGNANCY_LACTATION';
    severity: 'Mild' | 'Moderate' | 'Severe' | 'Critical';
    drugsInvolved: string[];
    description: string;
    clinicalRecommendation: string;
  }[];
}
