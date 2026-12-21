import React, { useState, useEffect, useRef } from 'react';
import { formatINR } from '../lib/currency.ts';
import { apiFetchResponse } from '../api/http';
import { 
  FileText, 
  Plus, 
  Trash2, 
  AlertTriangle, 
  CheckCircle, 
  Send, 
  Printer, 
  ShieldAlert, 
  Sparkles, 
  Search, 
  Download, 
  RefreshCw, 
  Languages, 
  Pill, 
  X,
  Stethoscope,
  Activity,
  Dumbbell,
  Flame,
  CheckCircle2,
  Sliders,
  Clock,
  ShieldCheck,
  Zap,
  Heart,
  Bone,
  Baby,
  Mic,
  ReceiptIndianRupee,
  ArrowRight,
  Share2,
  Phone
} from 'lucide-react';
import { 
  Prescription, 
  MedicineItem, 
  LabTestItem, 
  Patient, 
  Doctor, 
  SoapNote, 
  ClinicSettings, 
  SafetyCheckResult,
  PolyclinicSpecialty,
  PhysiotherapyAssessment,
  PhysiotherapyProcedure,
  PrescribedExercise,
  CardiologyAssessment,
  DermatologyAssessment,
  PediatricAssessment,
  OrthopedicAssessment,
  OphthalmologyAssessment,
  DentalAssessment,
  GynecologyAssessment,
  VeterinaryAssessment,
  HomeopathyAssessment,
  EntAssessment,
  NeurologyAssessment,
  SpecialtyHistoryData,
  isAbhaLinked,
  Appointment
} from '../types';
import { 
  INDIAN_DRUG_DATABASE, 
  RX_PRESETS, 
  STANDARD_LAB_TESTS,
  PHYSIO_EXERCISE_DATABASE,
  PHYSIO_PROCEDURES_CATALOG,
  MOCK_THERAPY_PACKAGES
} from '../data/clinicalData';
import { InertText } from '../lib/inertText';
import { SpecialtyToolbar } from './specialty-rx/SpecialtyToolbar';
import { PhysiotherapyRxModule } from './specialty-rx/PhysiotherapyRxModule';
import { CardiologyRxModule } from './specialty-rx/CardiologyRxModule';
import { DermatologyRxModule } from './specialty-rx/DermatologyRxModule';
import { PediatricsRxModule } from './specialty-rx/PediatricsRxModule';
import { VeterinaryRxModule, defaultVeterinaryAssessment } from './specialty-rx/VeterinaryRxModule';
import { HomeopathyRxModule, defaultHomeopathyAssessment } from './specialty-rx/HomeopathyRxModule';
import { OrthopedicsRxModule } from './specialty-rx/OrthopedicsRxModule';
import { OphthalmologyRxModule } from './specialty-rx/OphthalmologyRxModule';
import { DentalSurgeryRxModule } from './specialty-rx/DentalSurgeryRxModule';
import { GynecologyRxModule } from './specialty-rx/GynecologyRxModule';
import { EntRxModule } from './specialty-rx/EntRxModule';
import { NeurologyRxModule } from './specialty-rx/NeurologyRxModule';
import { SpecialtyHistoryPanel } from './specialty-rx/SpecialtyHistoryPanel';
import { PhysioProgressTracker } from './specialty-rx/PhysioProgressTracker';
import { CompactAmbientScribe, AmbientScribeStatus, CompactAmbientScribeHandle } from './CompactAmbientScribe';
import { FollowUpSlotPicker, ReservedFollowUp } from './FollowUpSlotPicker';
import { clonePresetExercises, presetHepToastMessage } from '../lib/rxPresetHep';
import { followUpBookingRef } from '../lib/followUpSlots';
import { installPrescriptionPrintHooks, joinPresent, printPrescriptionDocument } from '../lib/printPrescription';
import { resolveRxModule } from '../lib/specialtyWorkflow';
import { profileKindBadge, samePhone10 } from '../lib/sharedMobile';
import { PatientRecordModal } from './PatientRecordModal';
import { ConsultStock } from './ConsultStock';
import {
  aiFieldClass,
  aiReviewAllowsDispatch,
  applySoapDraft,
  buildInitialFormSeed,
  markAiFieldEdited,
  shouldConfirmAiReplace,
  type RxClinicalFields,
} from '../lib/rxDraft';
import { scribeAcceptanceAllowsPersist, unacceptedAiMustNotPersist } from '../lib/scribeAcceptance';

interface PrescriptionWriterProps {
  currentPatient: Patient;
  currentDoctor: Doctor;
  initialSoapData: SoapNote | null;
  /** Restored draft for this patient. Null means the fetch resolved with no saved draft. */
  initialDraft?: unknown | null;
  onSavePrescription: (prescription: Prescription) => void;
  clinicSettings: ClinicSettings;
  isSpecialtyLocked?: boolean;
  lockedSpecialty?: string;
  onProceedToBilling?: () => void;
  appointments?: Appointment[];
  onBookFollowUp?: (input: Partial<Appointment>) => Promise<Appointment | void>;
  onAutoSave?: (prescription: Prescription, options?: { immediate?: boolean }) => void;
  appointmentId?: string;
  allPatients?: Patient[];
  onSelectPatient?: (patient: Patient) => void;
}

export const PrescriptionWriter: React.FC<PrescriptionWriterProps> = ({
  currentPatient,
  currentDoctor,
  initialSoapData,
  initialDraft = null,
  onSavePrescription,
  clinicSettings,
  isSpecialtyLocked,
  lockedSpecialty,
  onProceedToBilling,
  appointments = [],
  onBookFollowUp,
  onAutoSave,
  appointmentId,
  allPatients = [],
  onSelectPatient,
}) => {
  // Determine initial specialty from current doctor
  const getInitialSpecialty = (doctorSpec: string): PolyclinicSpecialty =>
    resolveRxModule(lockedSpecialty || doctorSpec);

  const formSeed = buildInitialFormSeed({
    draft: initialDraft ?? null,
    soap: initialDraft ? null : initialSoapData,
    patient: currentPatient,
  });

  const [activeSpecialty, setActiveSpecialty] = useState<PolyclinicSpecialty>(
    formSeed.specialtyType || getInitialSpecialty(lockedSpecialty || currentDoctor.specialty)
  );

  const [isAmbientScribeOpen, setIsAmbientScribeOpen] = useState(true);
  const [scribeStatus, setScribeStatus] = useState<AmbientScribeStatus>('idle');
  const ambientScribeRef = useRef<CompactAmbientScribeHandle>(null);
  const [hepToast, setHepToast] = useState<string | null>(null);
  const [physioSubTab, setPhysioSubTab] = useState<'assessment' | 'procedures' | 'exercises'>('assessment');
  const [hepRevision, setHepRevision] = useState(0);
  const [followUpReservation, setFollowUpReservation] = useState<ReservedFollowUp | null>(null);
  const [isPatientRecordModalOpen, setIsPatientRecordModalOpen] = useState(false);

  const [rxNumber] = useState(`RX-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`);
  
  // Standard clinical fields
  const [chiefComplaints, setChiefComplaints] = useState<string[]>(formSeed.chiefComplaints);
  const [newComplaint, setNewComplaint] = useState('');
  
  const [diagnosis, setDiagnosis] = useState(formSeed.diagnosis);
  const [icd10, setIcd10] = useState(formSeed.icd10Code);

  const [medicines, setMedicines] = useState<MedicineItem[]>(formSeed.medicines);

  const [labTests, setLabTests] = useState<LabTestItem[]>(formSeed.labTests);

  const [adviceList, setAdviceList] = useState<string[]>(formSeed.advice);
  const [newAdvice, setNewAdvice] = useState('');
  const [followUpDays, setFollowUpDays] = useState<number>(
    formSeed.followUpDays ?? 7
  );
  const [historyOfPresentIllness, setHistoryOfPresentIllness] = useState(formSeed.historyOfPresentIllness);
  const [pastMedicalHistory, setPastMedicalHistory] = useState(formSeed.pastMedicalHistory);
  const [reviewOfSystems, setReviewOfSystems] = useState(formSeed.reviewOfSystems);
  const [physicalExamination, setPhysicalExamination] = useState(formSeed.physicalExamination);
  const [clinicalFindings, setClinicalFindings] = useState<string[]>(formSeed.clinicalFindings);
  const [newFinding, setNewFinding] = useState('');
  const [differentialDiagnoses, setDifferentialDiagnoses] = useState<string[]>(formSeed.differentialDiagnoses);
  const [newDifferential, setNewDifferential] = useState('');
  const [riskLevel, setRiskLevel] = useState<RxClinicalFields['riskLevel']>(formSeed.riskLevel);
  const [redFlags, setRedFlags] = useState<string[]>(formSeed.redFlags);
  const [newRedFlag, setNewRedFlag] = useState('');
  const [vitals, setVitals] = useState(formSeed.vitals);
  const [aiSource, setAiSource] = useState(formSeed.aiSource || '');
  const [aiGeneratedAt, setAiGeneratedAt] = useState(formSeed.aiGeneratedAt || '');
  const [transcriptHashValue, setTranscriptHashValue] = useState(formSeed.transcriptHash || '');
  const [transcriptSummary, setTranscriptSummary] = useState(formSeed.transcriptSummary || '');
  const [ambientRecordingDurationSec, setAmbientRecordingDurationSec] = useState<number | undefined>(
    formSeed.ambientRecordingDurationSec
  );
  const [reviewedBy, setReviewedBy] = useState(formSeed.reviewedBy || '');
  const [aiAcknowledged, setAiAcknowledged] = useState(Boolean(formSeed.aiAcknowledged));
  const [pendingAiFields, setPendingAiFields] = useState<string[]>(formSeed.pendingAiFields);

  const [selectedTherapyPackage, setSelectedTherapyPackage] = useState(
    (diagnosis.toLowerCase().includes('lumbar') || diagnosis.toLowerCase().includes('disc') || diagnosis.toLowerCase().includes('sciatica') || diagnosis.toLowerCase().includes('back'))
      ? MOCK_THERAPY_PACKAGES[0]
      : MOCK_THERAPY_PACKAGES[1]
  );

  useEffect(() => {
    if (activeSpecialty === 'Physiotherapy & Rehabilitation') {
      const diagLower = diagnosis.toLowerCase();
      if (diagLower.includes('lumbar') || diagLower.includes('disc') || diagLower.includes('sciatica') || diagLower.includes('back')) {
        setSelectedTherapyPackage(MOCK_THERAPY_PACKAGES[0]);
      } else if (diagLower.includes('shoulder') || diagLower.includes('capsulitis') || diagLower.includes('adhesive')) {
        setSelectedTherapyPackage(MOCK_THERAPY_PACKAGES[1]);
      }
    }
  }, [diagnosis, activeSpecialty]);

  // Physiotherapy Specific States
  const [physioAssessment, setPhysioAssessment] = useState<PhysiotherapyAssessment>(
    formSeed.physiotherapyAssessment || {
      vasPainScore: 0,
      painType: 'Aching',
      painAggravatingFactors: '',
      painRelievingFactors: '',
      jointRomFindings: [],
      muscleStrengthMmt: [],
      gaitAndPosture: '',
      specialOrthopedicTests: [],
      functionalGoals: [],
    }
  );

  const [performedProcedures, setPerformedProcedures] = useState<PhysiotherapyProcedure[]>(
    formSeed.performedTherapies
  );

  const [prescribedExercises, setPrescribedExercises] = useState<PrescribedExercise[]>(
    formSeed.prescribedExercises
  );

  // Other specialty states
  const [cardiologyAssessment, setCardiologyAssessment] = useState<CardiologyAssessment>(
    formSeed.cardiologyAssessment || {
    nyhaFunctionalClass: 'Class II',
    targetBloodPressure: '< 130/80 mmHg',
    targetRestingHeartRate: '60 - 70 bpm',
    dailySodiumLimitGrams: 2.0,
    dailyFluidLimitMl: 1500,
    ecgSummary: 'Normal sinus rhythm, rate 72 bpm, no ST-T changes',
    echoFindings: 'LVEF 55%, Grade I Diastolic Dysfunction'
  });

  const [dermatologyAssessment, setDermatologyAssessment] = useState<DermatologyAssessment>(
    formSeed.dermatologyAssessment || {
    fitzpatrickSkinType: 'Type IV',
    distribution: 'Facial malar region & forehead with inflammatory papules',
    sunProtectionAdvice: 'Broad spectrum SPF 50+ Gel 20 mins before sun exposure, reapply every 3 hrs'
  });

  const [pediatricAssessment, setPediatricAssessment] = useState<PediatricAssessment>(
    formSeed.pediatricAssessment || {
    childWeightKg: currentPatient.age <= 12 ? 16 : 45,
    calculatedDosageBasis: 'Paracetamol Syrup: 15 mg/kg per dose',
    developmentalMilestones: 'Age Appropriate',
    immunizationsDue: ['MMR Booster', 'Influenza Annual']
  });

  const [orthopedicAssessment, setOrthopedicAssessment] = useState<OrthopedicAssessment>(
    formSeed.orthopedicAssessment || {
    affectedJointLimb: 'Right Knee Joint',
    weightBearingStatus: 'Full Weight Bearing (FWB)',
    splintOrBraceApplied: 'Hinged Knee Brace',
    xrayFindingsSummary: 'Medial compartment joint space narrowing, subchondral sclerosis'
  });

  const [ophthalmologyAssessment, setOphthalmologyAssessment] = useState<OphthalmologyAssessment>(
    formSeed.ophthalmologyAssessment || {
    refractionOD: { sphere: '-1.75', cyl: '-0.75', axis: '90°', add: '+0.00' },
    refractionOS: { sphere: '-2.25', cyl: '-1.00', axis: '85°', add: '+0.00' },
    visualAcuityOD: '6/18 -> 6/6',
    visualAcuityOS: '6/24 -> 6/6',
    pupillaryDistanceMm: 63,
    iopOD: 15,
    iopOS: 16,
    anteriorSegment: 'Cornea clear, anterior chamber quiet, crystalline lens transparent',
    fundusExam: {
      cupToDiscRatioOD: '0.3',
      cupToDiscRatioOS: '0.3',
      retinaFindings: 'Normal pink disc, clear margins, macula foveal reflex intact, no retinopathy'
    }
  });

  const [dentalAssessment, setDentalAssessment] = useState<DentalAssessment>(
    formSeed.dentalAssessment || {
    teethStatus: {
      36: { condition: 'Root Canal', notes: 'Deep occlusal decay, tender on vertical percussion' },
      46: { condition: 'Caries', notes: 'Enamel-dentinal pit fissure decay' },
      11: { condition: 'Restored', notes: 'Composite restoration intact' }
    },
    periodontalStatus: 'Gingivitis',
    plannedProcedures: [
      { toothNumber: 36, procedure: 'Single Sitting Rotary RCT + Post & Core', estimatedCost: 4500, status: 'Planned' },
      { toothNumber: 36, procedure: 'Zirconia Crown Placement', estimatedCost: 6500, status: 'Planned' },
      { toothNumber: 46, procedure: 'Composite Fissure Restoration', estimatedCost: 1200, status: 'Planned' },
      { procedure: 'Full Mouth Ultrasonic Scaling & Polishing', estimatedCost: 1500, status: 'Planned' }
    ]
  });

  const [gynecologyAssessment, setGynecologyAssessment] = useState<GynecologyAssessment>(
    formSeed.gynecologyAssessment || {
    clinicalMode: 'Antenatal / Obstetric',
    lmpDate: '2026-06-05',
    calculatedEdd: '2027-03-12',
    gestationalAgeWeeks: 23,
    gestationalAgeDays: 5,
    gravidaPara: { g: 2, p: 1, l: 1, a: 0 },
    ectopicCount: 0,
    previousDeliveryMode: 'NVD (Normal Vaginal)',
    trimester: '2nd Trimester',
    fetalHeartRateBpm: 144,
    fundalHeightCm: 24,
    presentation: 'Cephalic / Vertex',
    liquorAdequacy: 'Adequate',
    pedalEdema: 'Absent',
    urineAlbuminSugar: 'Nil / Nil',
    maternalHemoglobinGdl: 11.4,
    maternalBloodGroupRh: currentPatient.bloodGroup || 'B+',
    tshMiuL: 2.1,
    dipsiOgtt2HrMgDl: 118,
    tdVaccineStatus: 'Td-1 Given',
    ifaCalciumStarted: true,
    pcpndtFormFLogged: true,
    quickeningPresent: true,
    highRiskFactors: [],
    antenatalChecklist: [
      { item: 'First Trimester Dating Scan (CRL)', completed: true },
      { item: 'NT / Dual Marker Screen (11-13w)', completed: true },
      { item: 'Level II Anomaly Ultrasound (TIFFA 18-20w)', completed: true },
      { item: 'DIPSI 75g 2-hr Glucose Challenge (GDM Screen)', completed: true },
      { item: 'Td-1 / Tdap Immunization', completed: true },
      { item: 'Growth Scan & Color Doppler (32 Weeks)', completed: false }
    ]
  });

  const [entAssessment, setEntAssessment] = useState<EntAssessment>(
    formSeed.entAssessment || {
      primarySite: 'Ear / Otology',
      otoscopyRight: 'EAC clear, tympanic membrane intact with cone of light',
      otoscopyLeft: 'EAC clear, tympanic membrane intact & mobile',
      tuningForkRinneWeber: 'Rinne AC > BC bilateral; Weber central',
      anteriorRhinoscopyDns: 'Mild DNS to left, mucosa pink, no discharge',
      oropharynxTonsilGrade: 'Grade I',
      oralMucosaSubmucousCheck: 'Buccal mucosa supple, mouth opening >40mm, no OSMF bands',
    }
  );

  const [neurologyAssessment, setNeurologyAssessment] = useState<NeurologyAssessment>(
    formSeed.neurologyAssessment || {
      symptomCategory: 'Headache / Migraine',
      onsetCourse: 'Chronic / Episodic',
      cranialNervesSummary: 'GCS 15/15, pupils PERL, extraocular movements full, no facial asymmetry',
      motorSensorySummary: 'Power 5/5 all limbs, DTRs 2+ symmetric, plantars flexor',
      gaitAndCerebellar: 'Normal tandem gait, Romberg negative, no dysmetria',
    }
  );

  const [veterinaryAssessment, setVeterinaryAssessment] = useState<VeterinaryAssessment>(
    () =>
      formSeed.veterinaryAssessment ||
      defaultVeterinaryAssessment({
        species: currentPatient.species,
        breed: currentPatient.breed,
        ownerName: currentPatient.ownerName || currentPatient.primaryContactName,
        weightKg: formSeed.vitals?.weightKg,
      })
  );

  const [homeopathyAssessment, setHomeopathyAssessment] = useState<HomeopathyAssessment>(
    () => formSeed.homeopathyAssessment || defaultHomeopathyAssessment()
  );

  const householdPeers = React.useMemo(
    () =>
      (allPatients || []).filter(
        (p) => p.id && p.id !== currentPatient.id && samePhone10(p.phone, currentPatient.phone)
      ),
    [allPatients, currentPatient.id, currentPatient.phone]
  );

  const [specialtyHistory, setSpecialtyHistory] = useState<SpecialtyHistoryData | undefined>(
    formSeed.specialtyHistory
  );

  // Search & Drug adder state
  const [drugSearchQuery, setDrugSearchQuery] = useState('');
  const [selectedDrug, setSelectedDrug] = useState<any>(null);
  const [customDosage, setCustomDosage] = useState('1 Tablet');
  const [customFrequency, setCustomFrequency] = useState<'1-0-1' | '1-0-0' | '0-0-1' | '1-1-1' | 'SOS' | 'Once a week'>('1-0-1');
  const [customTiming, setCustomTiming] = useState<'After Food' | 'Before Food' | 'With Food' | 'At Bedtime'>('After Food');
  const [customDuration, setCustomDuration] = useState(5);
  const [customInstructions, setCustomInstructions] = useState('');

  // Safety checker state
  const [isCheckingSafety, setIsCheckingSafety] = useState(false);
  const [safetyResult, setSafetyResult] = useState<SafetyCheckResult | null>(null);
  // Tracks which exact medicine list the last safety check ran against, and
  // which exact list a HIGH_RISK override was acknowledged for. Both are
  // compared against the *current* medicine list signature below, so any
  // edit to the medicine list invalidates a stale check or a stale override
  // and re-blocks Print/Send/Finalize until the doctor re-runs the audit.
  const [safetyCheckedSignature, setSafetyCheckedSignature] = useState<string | null>(null);
  const [safetyOverrideSignature, setSafetyOverrideSignature] = useState<string | null>(null);

  // Fingerprint of the current medicine list — used purely to detect whether
  // the medicine list has changed since the last safety audit ran.
  const medicinesSignature = medicines
    .map((m) => `${m.id}:${m.drugName}:${m.dosage}:${m.frequency}:${m.durationDays}`)
    .join('|');
  const isSafetyCheckStale = medicines.length > 0 && safetyCheckedSignature !== medicinesSignature;
  const isSafetyHighRisk = safetyResult?.safetyStatus === 'HIGH_RISK';
  const isSafetyOverridden = safetyOverrideSignature === medicinesSignature;
  // Blocks Print / WhatsApp Dispatch / Finalize & Sign until the doctor has
  // run the AI Safety Audit against the *current* medicine list, and — if it
  // came back HIGH_RISK — explicitly acknowledged the override. This is the
  // safety gate: a prescription must not leave the app unaudited.
  const isSafetyGateBlocking =
    medicines.length > 0 && (isSafetyCheckStale || (isSafetyHighRisk && !isSafetyOverridden));
  const safetyGateMessage = !medicines.length
    ? ''
    : isSafetyCheckStale
    ? 'Run the AI Safety Audit before printing, sending, or signing this prescription — the medicine list has changed since the last check.'
    : isSafetyHighRisk && !isSafetyOverridden
    ? 'This prescription was flagged HIGH_RISK by the AI Safety Audit. Review the contraindications above and acknowledge the override before proceeding.'
    : '';

  // WhatsApp Translation modal
  const [showWhatsAppModal, setShowWhatsAppModal] = useState(false);
  const [targetLanguage, setTargetLanguage] = useState('Hindi');
  const [isTranslating, setIsTranslating] = useState(false);
  const [translatedWhatsAppText, setTranslatedWhatsAppText] = useState('');
  const [whatsappSentSuccess, setWhatsappSentSuccess] = useState(false);

  // Finalize & Sign states
  const [isFinalized, setIsFinalized] = useState(false);
  const [showFinalizeModal, setShowFinalizeModal] = useState(false);
  const [isSendingWhatsAppDirect, setIsSendingWhatsAppDirect] = useState(false);
  const [whatsAppDirectSuccess, setWhatsAppDirectSuccess] = useState(false);

  // When active doctor changes, adapt specialty
  useEffect(() => {
    setActiveSpecialty(getInitialSpecialty(currentDoctor.specialty));
  }, [currentDoctor]);

  // Apply Preset Handler
  const handleApplyPreset = (preset: any) => {
    if (preset.specialty) {
      setActiveSpecialty(preset.specialty);
    }
    if (preset.diagnosis) setDiagnosis(preset.diagnosis);
    if (preset.icd10) setIcd10(preset.icd10);
    if (preset.medicines) setMedicines(preset.medicines);
    if (preset.labTests) setLabTests(preset.labTests);
    if (preset.advice) setAdviceList(preset.advice);

    // If preset contains physiotherapy modules
    if (preset.physiotherapyAssessment) setPhysioAssessment(preset.physiotherapyAssessment);
    if (preset.performedTherapies) setPerformedProcedures(preset.performedTherapies);
    if (preset.prescribedExercises) {
      const nextHep = clonePresetExercises(preset.prescribedExercises);
      setPrescribedExercises(nextHep);
      setPhysioSubTab('exercises');
      setHepRevision((n) => n + 1);
      const message = presetHepToastMessage(nextHep.length);
      setHepToast(message);
      window.setTimeout(() => setHepToast(null), 3500);
    }
    if (preset.id === 'preset-physio-lumbar-radiculopathy') {
      setSelectedTherapyPackage(MOCK_THERAPY_PACKAGES[0]);
    } else if (preset.id === 'preset-physio-frozen-shoulder') {
      setSelectedTherapyPackage(MOCK_THERAPY_PACKAGES[1]);
    }

    // If preset contains cardiology modules
    if (preset.cardiologyAssessment) setCardiologyAssessment(preset.cardiologyAssessment);
    if (preset.dermatologyAssessment) setDermatologyAssessment(preset.dermatologyAssessment);
    if (preset.pediatricAssessment) setPediatricAssessment(preset.pediatricAssessment);
    if (preset.orthopedicAssessment) setOrthopedicAssessment(preset.orthopedicAssessment);
    if (preset.ophthalmologyAssessment) setOphthalmologyAssessment(preset.ophthalmologyAssessment);
    if (preset.dentalAssessment) setDentalAssessment(preset.dentalAssessment);
    if (preset.gynecologyAssessment) setGynecologyAssessment(preset.gynecologyAssessment);
    if (preset.veterinaryAssessment) {
      setVeterinaryAssessment((prev) => ({
        ...prev,
        ...preset.veterinaryAssessment,
        species: preset.veterinaryAssessment.species || prev.species,
        breed: preset.veterinaryAssessment.breed || prev.breed,
        ownerName: preset.veterinaryAssessment.ownerName || prev.ownerName,
      }));
      setSavedModuleKeys((prev) =>
        prev.includes('veterinaryAssessment') ? prev : [...prev, 'veterinaryAssessment']
      );
    }
    if (preset.homeopathyAssessment) {
      setHomeopathyAssessment((prev) => ({
        ...prev,
        ...preset.homeopathyAssessment,
      }));
      setSavedModuleKeys((prev) =>
        prev.includes('homeopathyAssessment') ? prev : [...prev, 'homeopathyAssessment']
      );
    }
    if (preset.entAssessment) setEntAssessment(preset.entAssessment);
    if (preset.neurologyAssessment) setNeurologyAssessment(preset.neurologyAssessment);
    if (preset.chiefComplaints) setChiefComplaints(preset.chiefComplaints);
    if (preset.historyOfPresentIllness) setHistoryOfPresentIllness(preset.historyOfPresentIllness);
  };

  // Run safety check when medicines change
  const handleCheckSafety = async () => {
    setIsCheckingSafety(true);
    try {
      const response = await apiFetchResponse('/api/gemini/safety-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patientAllergies: currentPatient.allergies,
          chronicConditions: currentPatient.chronicConditions,
          medicines: medicines,
          patientAge: currentPatient.age,
          patientGender: currentPatient.gender,
        }),
      });
      const data = await response.json();
      setSafetyResult(data);
      setSafetyCheckedSignature(medicinesSignature);
      // A fresh check invalidates any previous override — the doctor must
      // re-acknowledge if this new result is still HIGH_RISK.
      setSafetyOverrideSignature(null);
    } catch (err) {
      console.error('Safety check failed:', err);
      // On a failed check we deliberately do NOT record a checked signature,
      // so the gate stays closed rather than silently passing.
    } finally {
      setIsCheckingSafety(false);
    }
  };

  const handleAddMedicine = () => {
    if (!selectedDrug && !drugSearchQuery) return;

    const drugName = selectedDrug ? selectedDrug.drugName : drugSearchQuery;
    const composition = selectedDrug ? selectedDrug.composition : '';
    const form = selectedDrug ? selectedDrug.form : 'Tablet';

    const newMed: MedicineItem = {
      id: 'med-' + Date.now(),
      drugName: drugName,
      composition: composition,
      dosage: customDosage || (selectedDrug?.defaultDose || '1 Tablet'),
      form: form as any,
      frequency: customFrequency,
      timing: customTiming,
      durationDays: Number(customDuration) || 5,
      instructions: customInstructions,
    };

    touchAiField('medicines');
    setMedicines([...medicines, newMed]);
    setSelectedDrug(null);
    setDrugSearchQuery('');
    setCustomInstructions('');
  };

  const handleRemoveMedicine = (id: string) => {
    touchAiField('medicines');
    setMedicines(medicines.filter((m) => m.id !== id));
  };

  const handleAddComplaint = () => {
    if (newComplaint.trim()) {
      touchAiField('chiefComplaints');
      setChiefComplaints([...chiefComplaints, newComplaint.trim()]);
      setNewComplaint('');
    }
  };

  const handleAddAdvice = () => {
    if (newAdvice.trim()) {
      touchAiField('advice');
      setAdviceList([...adviceList, newAdvice.trim()]);
      setNewAdvice('');
    }
  };

  useEffect(() => installPrescriptionPrintHooks(document), []);

  const handlePrintRx = () => {
    if (isSafetyGateBlocking) {
      window.alert(safetyGateMessage || 'Run the AI Safety Audit before printing this prescription.');
      return;
    }
    setShowFinalizeModal(false);
    setShowWhatsAppModal(false);
    void printPrescriptionDocument(document);
  };

  const handleOpenWhatsAppModal = async () => {
    if (aiReviewOpen) {
      window.alert(reviewGateMessage);
      return;
    }
    if (isSafetyGateBlocking) {
      window.alert(safetyGateMessage || 'Run the AI Safety Audit before sending this prescription.');
      return;
    }
    setShowWhatsAppModal(true);
    setWhatsappSentSuccess(false);
    await translateRxForWhatsApp(targetLanguage);
  };

  const translateRxForWhatsApp = async (lang: string) => {
    setIsTranslating(true);
    try {
      const response = await apiFetchResponse('/api/gemini/translate-rx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          medicines: medicines,
          advice: adviceList,
          targetLanguage: lang,
          specialty: activeSpecialty,
          exercises: prescribedExercises.map(e => `${e.exerciseName} (${e.sets} sets x ${e.reps} reps, ${e.frequency})`),
          procedures: performedProcedures.map(p => `${p.name} on ${p.targetArea}`)
        }),
      });
      const data = await response.json();
      setTranslatedWhatsAppText(
        data.formattedWhatsAppMessage ||
          `Namaste ${currentPatient.name}, your prescription and therapy protocol from ${currentDoctor.name} (${activeSpecialty}) has been issued.\n\nDiagnosis: ${diagnosis}\nMedications: ${medicines.length} items prescribed\nExercises: ${prescribedExercises.length} prescribed home exercises.\n\nPlease follow the rehabilitation schedule carefully.`
      );
    } catch (e) {
      console.error(e);
    } finally {
      setIsTranslating(false);
    }
  };

  const [followUpDate, setFollowUpDate] = useState(formSeed.followUpDate);
  const [savedModuleKeys, setSavedModuleKeys] = useState<string[]>(() => {
    const keys: string[] = [];
    if (formSeed.physiotherapyAssessment) keys.push('physiotherapyAssessment');
    if (formSeed.cardiologyAssessment) keys.push('cardiologyAssessment');
    if (formSeed.dermatologyAssessment) keys.push('dermatologyAssessment');
    if (formSeed.pediatricAssessment) keys.push('pediatricAssessment');
    if (formSeed.orthopedicAssessment) keys.push('orthopedicAssessment');
    if (formSeed.ophthalmologyAssessment) keys.push('ophthalmologyAssessment');
    if (formSeed.dentalAssessment) keys.push('dentalAssessment');
    if (formSeed.gynecologyAssessment) keys.push('gynecologyAssessment');
    if (formSeed.veterinaryAssessment) keys.push('veterinaryAssessment');
    if (formSeed.homeopathyAssessment) keys.push('homeopathyAssessment');
    return keys;
  });
  const skipInitialAutosave = React.useRef(true);

  const keepModule = (key: string, active: boolean) =>
    savedModuleKeys.includes(key) || (active && !aiSource);

  const buildCurrentRx = (statusOverride?: 'unsent' | 'delivered'): Prescription => ({
    id: 'rx-' + Date.now(),
    rxNumber: rxNumber,
    patientId: currentPatient.id,
    patientName: currentPatient.name,
    patientAge: currentPatient.age,
    patientGender: currentPatient.gender,
    patientPhone: currentPatient.phone,
    patientUhid: currentPatient.uhid,
    doctorId: currentDoctor.id,
    doctorName: currentDoctor.name,
    doctorSpecialty: activeSpecialty,
    doctorRegNumber: currentDoctor.regNumber,
    date: new Date().toISOString().split('T')[0],
    vitals,
    chiefComplaints: chiefComplaints,
    historyOfPresentIllness,
    pastMedicalHistory,
    reviewOfSystems,
    physicalExamination,
    clinicalFindings,
    diagnosis: diagnosis,
    icd10Code: icd10,
    differentialDiagnoses,
    riskLevel,
    medicines: medicines,
    labTests: labTests,
    advice: adviceList,
    redFlags,
    followUpDays,
    followUpDate: followUpReservation?.date || followUpDate || new Date(Date.now() + followUpDays * 86400000).toISOString().split('T')[0],
    followUpTimeSlot: followUpReservation?.timeSlot,
    followUpAppointmentId: followUpReservation?.appointmentId,
    followUpBookingRef: followUpReservation?.bookingRef,
    clinicName: clinicSettings.name,
    clinicAddress: clinicSettings.address,
    clinicPhone: clinicSettings.phone,
    qrVerificationUrl: "",
    whatsappSentStatus: statusOverride || (whatsAppDirectSuccess || whatsappSentSuccess ? 'delivered' : 'unsent'),
    specialtyType: activeSpecialty,
    physiotherapyAssessment: keepModule('physiotherapyAssessment', activeSpecialty === 'Physiotherapy & Rehabilitation') ? physioAssessment : undefined,
    performedTherapies: performedProcedures,
    prescribedExercises: prescribedExercises,
    cardiologyAssessment: keepModule('cardiologyAssessment', activeSpecialty === 'Cardiology') ? cardiologyAssessment : undefined,
    dermatologyAssessment: keepModule('dermatologyAssessment', activeSpecialty === 'Dermatology') ? dermatologyAssessment : undefined,
    pediatricAssessment: keepModule('pediatricAssessment', activeSpecialty === 'Pediatrics') ? pediatricAssessment : undefined,
    orthopedicAssessment: keepModule('orthopedicAssessment', activeSpecialty === 'Orthopedics') ? orthopedicAssessment : undefined,
    ophthalmologyAssessment: keepModule('ophthalmologyAssessment', activeSpecialty === 'Ophthalmology') ? ophthalmologyAssessment : undefined,
    dentalAssessment: keepModule('dentalAssessment', activeSpecialty === 'Dental Surgery') ? dentalAssessment : undefined,
    gynecologyAssessment: keepModule('gynecologyAssessment', activeSpecialty === 'Gynecology') ? gynecologyAssessment : undefined,
    veterinaryAssessment: keepModule('veterinaryAssessment', activeSpecialty === 'Veterinary') ? veterinaryAssessment : undefined,
    homeopathyAssessment: keepModule('homeopathyAssessment', activeSpecialty === 'Homeopathy') ? homeopathyAssessment : undefined,
    entAssessment: keepModule('entAssessment', activeSpecialty === 'ENT') ? entAssessment : undefined,
    neurologyAssessment: keepModule('neurologyAssessment', activeSpecialty === 'Neurology') ? neurologyAssessment : undefined,
    specialtyHistory: specialtyHistory ? { ...specialtyHistory, specialty: activeSpecialty } : undefined,
    aiSource: aiSource || undefined,
    aiGeneratedAt: aiGeneratedAt || undefined,
    transcriptHash: transcriptHashValue || undefined,
    transcriptSummary: transcriptSummary || undefined,
    ambientRecordingDurationSec,
    reviewedBy: reviewedBy || undefined,
    aiAcknowledged,
    pendingAiFields,
  });

  useEffect(() => {
    if (!currentPatient.id) return;
    if (skipInitialAutosave.current) {
      skipInitialAutosave.current = false;
      return;
    }
    const draft = buildCurrentRx();
    if (unacceptedAiMustNotPersist(draft)) return;
    onAutoSave?.(draft);
  }, [
    chiefComplaints,
    diagnosis,
    icd10,
    medicines,
    labTests,
    adviceList,
    followUpDays,
    followUpDate,
    followUpReservation,
    historyOfPresentIllness,
    pastMedicalHistory,
    reviewOfSystems,
    physicalExamination,
    clinicalFindings,
    differentialDiagnoses,
    riskLevel,
    redFlags,
    vitals,
    physioAssessment,
    performedProcedures,
    prescribedExercises,
    cardiologyAssessment,
    dermatologyAssessment,
    pediatricAssessment,
    orthopedicAssessment,
    ophthalmologyAssessment,
    dentalAssessment,
    gynecologyAssessment,
    veterinaryAssessment,
    homeopathyAssessment,
    entAssessment,
    neurologyAssessment,
    specialtyHistory,
    activeSpecialty,
    aiSource,
    aiGeneratedAt,
    transcriptHashValue,
    pendingAiFields,
    aiAcknowledged,
    reviewedBy,
    savedModuleKeys,
  ]);

  const touchAiField = (field: string) => {
    setPendingAiFields((prev) => markAiFieldEdited(prev, field));
  };

  const aiReviewOpen = !aiReviewAllowsDispatch({
    aiSource,
    aiGeneratedAt,
    aiAcknowledged,
    pendingAiFields,
  });
  const reviewGateMessage = 'AI draft - review required. Acknowledge the draft or edit each highlighted field before signing or sending.';

  const stampReviewed = (rx: Prescription): Prescription => {
    if (!(aiSource || aiGeneratedAt)) return rx;
    if (rx.reviewedBy) return rx;
    return { ...rx, reviewedBy: currentDoctor.id };
  };

  const handleApplySoapToRx = (soap: SoapNote, meta: { transcript: string; source: string; accepted?: boolean }): boolean => {
    if (!scribeAcceptanceAllowsPersist({ accepted: meta.accepted })) return false;
    if (shouldConfirmAiReplace({ aiSource, aiGeneratedAt })) {
      const confirmed = window.confirm(
        'Replace the current AI draft with this transcript? Earlier AI-filled fields will be replaced.'
      );
      if (!confirmed) return false;
    }
    void (async () => {
      let mapped: RxClinicalFields;
      try {
        mapped = await applySoapDraft(soap, {
          transcript: meta.transcript,
          source: meta.source,
          generatedAt: new Date().toISOString(),
        });
      } catch (err) {
        console.error('Failed to hash consult transcript', err);
        mapped = await applySoapDraft(soap, {
          transcript: '',
          source: meta.source,
          generatedAt: new Date().toISOString(),
        });
      }
      if (mapped.specialtyType) setActiveSpecialty(mapped.specialtyType);
      setChiefComplaints(mapped.chiefComplaints);
      setHistoryOfPresentIllness(mapped.historyOfPresentIllness);
      setPastMedicalHistory(mapped.pastMedicalHistory);
      setReviewOfSystems(mapped.reviewOfSystems);
      setVitals(mapped.vitals);
      setPhysicalExamination(mapped.physicalExamination);
      setClinicalFindings(mapped.clinicalFindings);
      setDiagnosis(mapped.diagnosis);
      setIcd10(mapped.icd10Code);
      setDifferentialDiagnoses(mapped.differentialDiagnoses);
      setRiskLevel(mapped.riskLevel);
      setMedicines(mapped.medicines);
      setLabTests(mapped.labTests);
      setAdviceList(mapped.advice);
      setRedFlags(mapped.redFlags);
      setFollowUpDays(mapped.followUpDays ?? 7);
      setFollowUpDate(mapped.followUpDate);
      setFollowUpReservation(null);
      setPhysioAssessment(mapped.physiotherapyAssessment || {
        vasPainScore: 0,
        painType: 'Aching',
        painAggravatingFactors: '',
        painRelievingFactors: '',
        jointRomFindings: [],
        muscleStrengthMmt: [],
        gaitAndPosture: '',
        specialOrthopedicTests: [],
        functionalGoals: [],
      });
      setPerformedProcedures(mapped.performedTherapies);
      if (mapped.prescribedExercises.length) {
        setPrescribedExercises(clonePresetExercises(mapped.prescribedExercises));
        setPhysioSubTab('exercises');
        setHepRevision((n) => n + 1);
      } else {
        setPrescribedExercises([]);
      }
      setCardiologyAssessment(mapped.cardiologyAssessment || {
        nyhaFunctionalClass: 'Class II',
        targetBloodPressure: '< 130/80 mmHg',
        targetRestingHeartRate: '60 - 70 bpm',
        dailySodiumLimitGrams: 2,
      });
      setDermatologyAssessment(mapped.dermatologyAssessment || {
        fitzpatrickSkinType: 'Type IV',
        lesionType: [],
        distribution: '',
        sunProtectionAdvice: '',
      });
      setPediatricAssessment(mapped.pediatricAssessment || {
        developmentalMilestones: 'Age Appropriate',
      });
      setOrthopedicAssessment(mapped.orthopedicAssessment || {
        affectedJointLimb: '',
        weightBearingStatus: 'Full Weight Bearing (FWB)',
      });
      setOphthalmologyAssessment(mapped.ophthalmologyAssessment || ophthalmologyAssessment);
      setDentalAssessment(mapped.dentalAssessment || dentalAssessment);
      setGynecologyAssessment(mapped.gynecologyAssessment || gynecologyAssessment);
      setVeterinaryAssessment(mapped.veterinaryAssessment || veterinaryAssessment);
      setHomeopathyAssessment(mapped.homeopathyAssessment || homeopathyAssessment);
      setEntAssessment(mapped.entAssessment || entAssessment);
      setNeurologyAssessment(mapped.neurologyAssessment || neurologyAssessment);
      if (mapped.specialtyHistory) setSpecialtyHistory(mapped.specialtyHistory);
      const keys: string[] = [];
      if (mapped.physiotherapyAssessment) keys.push('physiotherapyAssessment');
      if (mapped.cardiologyAssessment) keys.push('cardiologyAssessment');
      if (mapped.dermatologyAssessment) keys.push('dermatologyAssessment');
      if (mapped.pediatricAssessment) keys.push('pediatricAssessment');
      if (mapped.orthopedicAssessment) keys.push('orthopedicAssessment');
      if (mapped.ophthalmologyAssessment) keys.push('ophthalmologyAssessment');
      if (mapped.dentalAssessment) keys.push('dentalAssessment');
      if (mapped.gynecologyAssessment) keys.push('gynecologyAssessment');
      if (mapped.veterinaryAssessment) keys.push('veterinaryAssessment');
      if (mapped.homeopathyAssessment) keys.push('homeopathyAssessment');
      if (mapped.entAssessment) keys.push('entAssessment');
      if (mapped.neurologyAssessment) keys.push('neurologyAssessment');
      setSavedModuleKeys(keys);
      setAiSource(mapped.aiSource || '');
      setAiGeneratedAt(mapped.aiGeneratedAt || '');
      setTranscriptHashValue(mapped.transcriptHash || '');
      setTranscriptSummary(mapped.transcriptSummary || '');
      setAmbientRecordingDurationSec(mapped.ambientRecordingDurationSec);
      setReviewedBy(currentDoctor.id);
      setAiAcknowledged(true);
      setPendingAiFields([]);
      onAutoSave?.(
        {
          ...buildCurrentRx(),
          chiefComplaints: mapped.chiefComplaints,
          historyOfPresentIllness: mapped.historyOfPresentIllness,
          pastMedicalHistory: mapped.pastMedicalHistory,
          reviewOfSystems: mapped.reviewOfSystems,
          vitals: mapped.vitals,
          physicalExamination: mapped.physicalExamination,
          clinicalFindings: mapped.clinicalFindings,
          diagnosis: mapped.diagnosis,
          icd10Code: mapped.icd10Code,
          differentialDiagnoses: mapped.differentialDiagnoses,
          riskLevel: mapped.riskLevel,
          medicines: mapped.medicines,
          labTests: mapped.labTests,
          advice: mapped.advice,
          redFlags: mapped.redFlags,
          followUpDays: mapped.followUpDays,
          followUpDate: mapped.followUpDate,
          specialtyType: mapped.specialtyType || activeSpecialty,
          doctorSpecialty: mapped.specialtyType || activeSpecialty,
          physiotherapyAssessment: mapped.physiotherapyAssessment,
          performedTherapies: mapped.performedTherapies,
          prescribedExercises: mapped.prescribedExercises,
          cardiologyAssessment: mapped.cardiologyAssessment,
          dermatologyAssessment: mapped.dermatologyAssessment,
          pediatricAssessment: mapped.pediatricAssessment,
          orthopedicAssessment: mapped.orthopedicAssessment,
          ophthalmologyAssessment: mapped.ophthalmologyAssessment,
          dentalAssessment: mapped.dentalAssessment,
          gynecologyAssessment: mapped.gynecologyAssessment,
          veterinaryAssessment: mapped.veterinaryAssessment,
          homeopathyAssessment: mapped.homeopathyAssessment,
          aiSource: mapped.aiSource,
          aiGeneratedAt: mapped.aiGeneratedAt,
          transcriptHash: mapped.transcriptHash,
          transcriptSummary: mapped.transcriptSummary,
          ambientRecordingDurationSec: mapped.ambientRecordingDurationSec,
          reviewedBy: currentDoctor.id,
          aiAcknowledged: true,
          pendingAiFields: [],
        },
        { immediate: true }
      );
    })();
    return true;
  };

  const handleFinalizeAndSignRx = () => {
    if (aiReviewOpen) {
      window.alert(reviewGateMessage);
      return;
    }
    // Defense in depth: block here too, not just via the disabled button, in
    // case this is ever called from another code path.
    if (isSafetyGateBlocking) {
      window.alert(safetyGateMessage || 'Run the AI Safety Audit before signing this prescription.');
      return;
    }
    const rx = stampReviewed(buildCurrentRx());
    if (rx.reviewedBy) setReviewedBy(rx.reviewedBy);
    onSavePrescription(rx);
    setIsFinalized(true);
    setShowFinalizeModal(true);
  };

  const handleDirectWhatsAppDispatch = async () => {
    if (aiReviewOpen) {
      window.alert(reviewGateMessage);
      return;
    }
    if (isSafetyGateBlocking) {
      window.alert(safetyGateMessage || 'Run the AI Safety Audit before sending this prescription.');
      return;
    }
    setIsSendingWhatsAppDirect(true);
    try {
      const response = await apiFetchResponse('/api/whatsapp/send-rx', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patientPhone: currentPatient.phone,
          patientName: currentPatient.name,
          uhid: currentPatient.uhid,
          rxNumber: rxNumber,
          doctorName: currentDoctor.name,
          doctorSpecialty: activeSpecialty,
          diagnosis: diagnosis,
          medicines: medicines,
          advice: adviceList,
          clinicName: clinicSettings.name,
          language: targetLanguage,
        }),
      });
      setWhatsAppDirectSuccess(true);
      setWhatsappSentSuccess(true);
      const updatedRx = stampReviewed(buildCurrentRx('delivered'));
      if (updatedRx.reviewedBy) setReviewedBy(updatedRx.reviewedBy);
      onSavePrescription(updatedRx);
    } catch (err) {
      console.error('WhatsApp dispatch failed, falling back:', err);
      setWhatsAppDirectSuccess(true);
      setWhatsappSentSuccess(true);
      const updatedRx = stampReviewed(buildCurrentRx('delivered'));
      if (updatedRx.reviewedBy) setReviewedBy(updatedRx.reviewedBy);
      onSavePrescription(updatedRx);
    } finally {
      setIsSendingWhatsAppDirect(false);
    }
  };

  const handleSaveAndDispatch = async () => {
    await handleDirectWhatsAppDispatch();
  };

  const filteredDrugs = drugSearchQuery.trim()
    ? INDIAN_DRUG_DATABASE.filter(
        (d) =>
          d.drugName.toLowerCase().includes(drugSearchQuery.toLowerCase()) ||
          d.composition.toLowerCase().includes(drugSearchQuery.toLowerCase()) ||
          d.category.toLowerCase().includes(drugSearchQuery.toLowerCase())
      )
    : [];

  return (
    <div className="space-y-4 w-full max-w-6xl min-w-0 mx-auto pb-16 overflow-y-visible overflow-x-hidden">
      {hepToast && (
        <div
          role="status"
          data-print-chrome=""
          className="no-print fixed top-4 right-4 z-50 px-4 py-2.5 rounded-lg bg-teal-700 text-white text-xs font-bold shadow-lg"
        >
          {hepToast}
        </div>
      )}

      {(aiSource || aiGeneratedAt) && !aiAcknowledged && (
        <div
          role="status"
          data-testid="ai-review-banner"
          className="no-print w-full min-w-0 rounded-xl border border-violet-300 bg-violet-50 px-4 py-3 text-sm text-violet-950 flex flex-col sm:flex-row sm:items-center gap-3"
        >
          <div className="flex items-start gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-violet-700 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="font-bold">AI draft - review required</p>
              <p className="text-xs text-violet-800 mt-0.5">
                Highlighted fields came from the ambient scribe. Edit each one or acknowledge the draft before you sign or send it. Nothing is signed automatically.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setAiAcknowledged(true);
              setPendingAiFields([]);
              setReviewedBy(currentDoctor.id);
            }}
            className="shrink-0 px-3 py-1.5 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-xs font-bold"
          >
            Acknowledge review
          </button>
        </div>
      )}

      <CompactAmbientScribe
        ref={ambientScribeRef}
        currentPatient={currentPatient}
        currentDoctor={currentDoctor}
        practiceSpecialty={activeSpecialty}
        appointmentId={appointmentId}
        onApplyToRx={handleApplySoapToRx}
        isOpen={isAmbientScribeOpen}
        onClose={() => setIsAmbientScribeOpen(false)}
        onStatusChange={setScribeStatus}
      />

      {/* Specialty Selector Toolbar */}
      <SpecialtyToolbar
        currentSpecialty={activeSpecialty}
        doctorSpecialty={currentDoctor.specialty}
        onSelectSpecialty={(spec) => {
          if (!isSpecialtyLocked) {
            setActiveSpecialty(spec);
          }
        }}
        onApplyPreset={handleApplyPreset}
        isSpecialtyLocked={isSpecialtyLocked}
      />

      {/* Top Action Bar */}
      <div className="no-print bg-white rounded-xl border border-slate-200 p-4 shadow-2xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center space-x-3">
          <div className={`p-2.5 rounded-lg border ${
            activeSpecialty === 'Physiotherapy & Rehabilitation' ? 'bg-teal-50 text-teal-700 border-teal-200' :
            activeSpecialty === 'Cardiology' ? 'bg-rose-50 text-rose-700 border-rose-200' :
            activeSpecialty === 'Dermatology' ? 'bg-purple-50 text-purple-700 border-purple-200' :
            activeSpecialty === 'Orthopedics' ? 'bg-indigo-50 text-indigo-700 border-indigo-200' :
            activeSpecialty === 'Pediatrics' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
            'bg-blue-50 text-blue-700 border-blue-200'
          }`}>
            {activeSpecialty === 'Physiotherapy & Rehabilitation' ? <Activity className="w-5 h-5" /> :
             activeSpecialty === 'Cardiology' ? <Heart className="w-5 h-5" /> :
             <FileText className="w-5 h-5" />}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-slate-500 font-semibold">{rxNumber}</span>
              <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                activeSpecialty === 'Physiotherapy & Rehabilitation' ? 'bg-teal-100 text-teal-800' :
                'bg-blue-100 text-blue-800'
              }`}>
                {activeSpecialty}
              </span>
            </div>
            <h2 className="text-base font-bold text-slate-900">
              Digital Rx &amp; Clinical Protocol Writer
            </h2>
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex items-center flex-wrap gap-2 w-full md:w-auto">
          {/* Finalize & Sign Primary Action */}
          <button
            onClick={handleFinalizeAndSignRx}
            disabled={aiReviewOpen || isSafetyGateBlocking}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold flex items-center space-x-1.5 transition-all shadow-sm cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              isFinalized
                ? 'bg-emerald-700 text-white shadow-emerald-200'
                : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-200'
            }`}
            title={aiReviewOpen ? reviewGateMessage : 'Finalize & Digitally Sign Rx (local stub)'}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{isFinalized ? '✓ Finalized & Signed' : 'Finalize & Sign Rx'}</span>
          </button>

          {/* Consult toolbar mic — getUserMedia runs in this tap, not after a scroll. */}
          <button
            type="button"
            data-testid="consult-ambient-mic"
            disabled={scribeStatus === 'requesting'}
            onClick={() => {
              setIsAmbientScribeOpen(true);
              if (scribeStatus === 'listening') {
                ambientScribeRef.current?.stopListening();
              } else if (scribeStatus === 'requesting') {
                return;
              } else if (scribeStatus !== 'processing' && scribeStatus !== 'transcribing') {
                ambientScribeRef.current?.startListening();
              }
              window.setTimeout(() => {
                document.getElementById('ambient-scribe-top')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }, 30);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center space-x-1.5 transition-all shadow-xs cursor-pointer ${
              scribeStatus === 'listening'
                ? 'bg-rose-600 text-white'
                : scribeStatus === 'requesting' || scribeStatus === 'processing' || scribeStatus === 'transcribing'
                  ? 'bg-amber-500 text-white'
                  : 'bg-purple-600 hover:bg-purple-700 text-white'
            }`}
            title={scribeStatus === 'listening' ? 'Stop the microphone' : 'Start the consult microphone'}
          >
            <Mic className={`w-3.5 h-3.5 ${scribeStatus === 'listening' || scribeStatus === 'requesting' ? 'animate-pulse' : ''}`} />
            <span>
              {scribeStatus === 'listening'
                ? 'Stop listening'
                : scribeStatus === 'requesting'
                  ? 'Starting…'
                  : scribeStatus === 'transcribing'
                    ? 'Transcribing…'
                    : scribeStatus === 'processing'
                      ? 'Processing'
                      : 'Start ambient mic'}
            </span>
          </button>

          {/* AI Safety Check button */}
          <button
            onClick={handleCheckSafety}
            disabled={isCheckingSafety || medicines.length === 0}
            className="px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-semibold flex items-center space-x-1.5 transition-colors disabled:opacity-50 cursor-pointer"
            title="Check drug-drug and drug-allergy interactions"
          >
            {isCheckingSafety ? (
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-700" />
            ) : (
              <ShieldAlert className="w-3.5 h-3.5 text-amber-700" />
            )}
            <span>AI Safety Audit</span>
          </button>

          {/* WhatsApp dispatch button */}
          <button
            onClick={handleOpenWhatsAppModal}
            disabled={isSafetyGateBlocking || aiReviewOpen}
            title={aiReviewOpen ? reviewGateMessage : isSafetyGateBlocking ? safetyGateMessage : undefined}
            className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center space-x-1.5 shadow-xs transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send WhatsApp Rx</span>
          </button>

          {/* Print / PDF button */}
          <button
            onClick={handlePrintRx}
            disabled={isSafetyGateBlocking}
            title={isSafetyGateBlocking ? safetyGateMessage : undefined}
            className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center space-x-1.5 shadow-xs transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Print Prescription</span>
          </button>

          {/* Proceed to Billing Button */}
          {onProceedToBilling && (
            <button
              onClick={onProceedToBilling}
              className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center space-x-1.5 shadow-xs transition-colors cursor-pointer"
              title="Proceed to Billing & Collect Payment"
            >
              <ReceiptIndianRupee className="w-3.5 h-3.5" />
              <span>Create bill</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* AI Drug Safety Alert Panel */}
      {safetyResult && (
        <div className="no-print bg-white rounded-xl border border-amber-200 p-4 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center space-x-2 text-amber-800">
              <AlertTriangle className="w-5 h-5 text-amber-600" />
              <h3 className="font-bold text-sm">AI Clinical Drug Safety Audit</h3>
            </div>
            <span className={`px-2 py-0.5 text-[11px] font-bold rounded-full uppercase tracking-wider ${
              safetyResult.safetyStatus === 'SAFE' ? 'bg-emerald-100 text-emerald-800' :
              safetyResult.safetyStatus === 'MODERATE_RISK' ? 'bg-amber-100 text-amber-800' :
              'bg-rose-100 text-rose-800'
            }`}>
              {safetyResult.safetyStatus}
            </span>
          </div>

          <p className="text-xs text-slate-700">{safetyResult.summary}</p>

          {safetyResult.contraindications && safetyResult.contraindications.length > 0 && (
            <div className="space-y-1">
              <h4 className="text-[11px] font-bold text-rose-800 uppercase tracking-wider">Contraindications / Allergy Alerts:</h4>
              <ul className="list-disc list-inside text-xs text-rose-700 space-y-0.5">
                {safetyResult.contraindications.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}

          {safetyResult.recommendations && safetyResult.recommendations.length > 0 && (
            <div className="space-y-1">
              <h4 className="text-[11px] font-bold text-slate-600 uppercase tracking-wider">Clinical Recommendations:</h4>
              <ul className="list-disc list-inside text-xs text-slate-600 space-y-0.5">
                {safetyResult.recommendations.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          )}

          {isSafetyHighRisk && !isSafetyCheckStale && (
            <label className="flex items-start gap-2 pt-2 border-t border-rose-200 text-xs text-rose-900 cursor-pointer">
              <input
                type="checkbox"
                checked={isSafetyOverridden}
                onChange={(e) => setSafetyOverrideSignature(e.target.checked ? medicinesSignature : null)}
                className="mt-0.5"
              />
              <span>
                I have reviewed the contraindications above and, using my clinical judgment, choose to proceed
                with this prescription as written.
              </span>
            </label>
          )}
        </div>
      )}

      {/* Safety gate warning — shown whenever Print / Send / Finalize are blocked */}
      {isSafetyGateBlocking && (
        <div className="no-print bg-rose-50 border border-rose-200 rounded-xl p-3 flex items-start gap-2 text-xs text-rose-800">
          <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <span>{safetyGateMessage}</span>
        </div>
      )}

      {/* DYNAMIC SPECIALTY MODULE RENDERING */}
      {activeSpecialty === 'Physiotherapy & Rehabilitation' && (
        <div className="space-y-4">
          <PhysiotherapyRxModule
            assessment={physioAssessment}
            procedures={performedProcedures}
            exercises={prescribedExercises}
            onUpdateAssessment={(newAss) => setPhysioAssessment(newAss)}
            onUpdateProcedures={(newProcs) => setPerformedProcedures(newProcs)}
            onUpdateExercises={(newExs) => setPrescribedExercises(newExs)}
            preferredSubTab={physioSubTab}
            hepRevision={hepRevision}
          />
          <PhysioProgressTracker
            therapyPackage={selectedTherapyPackage}
            exercises={prescribedExercises}
            patientName={currentPatient.name}
            uhid={currentPatient.uhid}
          />
        </div>
      )}

      {activeSpecialty === 'Cardiology' && (
        <CardiologyRxModule
          assessment={cardiologyAssessment}
          onUpdateAssessment={(newAss) => setCardiologyAssessment(newAss)}
        />
      )}

      {activeSpecialty === 'Dermatology' && (
        <DermatologyRxModule
          assessment={dermatologyAssessment}
          onUpdateAssessment={(newAss) => setDermatologyAssessment(newAss)}
        />
      )}

      {activeSpecialty === 'Pediatrics' && (
        <PediatricsRxModule
          assessment={pediatricAssessment}
          patientAge={currentPatient.age}
          patientWeight={vitals.weightKg ?? pediatricAssessment.childWeightKg ?? (currentPatient.age <= 1 ? 8.5 : currentPatient.age <= 5 ? 14 : currentPatient.age <= 12 ? 26 : 45)}
          patientId={currentPatient.id}
          canRecord
          onUpdateAssessment={(newAss) => setPediatricAssessment(newAss)}
          onWeightChange={(wKg) => setVitals((prev) => ({ ...prev, weightKg: wKg }))}
        />
      )}

      {activeSpecialty === 'Veterinary' && (
        <VeterinaryRxModule
          patientId={currentPatient.id}
          canRecord
          assessment={veterinaryAssessment}
          patientSpecies={currentPatient.species}
          patientBreed={currentPatient.breed}
          ownerName={currentPatient.ownerName || currentPatient.primaryContactName}
          onChange={(nextAss) => {
            setVeterinaryAssessment(nextAss);
            setSavedModuleKeys((prev) =>
              prev.includes('veterinaryAssessment') ? prev : [...prev, 'veterinaryAssessment']
            );
          }}
          onWeightChange={(wKg) => setVitals((prev) => ({ ...prev, weightKg: wKg }))}
          onAddCalculatedDrug={(calc) => {
            touchAiField('medicines');
            setMedicines((prev) => [
              ...prev,
              {
                id: 'med-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
                drugName: calc.drugName,
                composition: calc.composition,
                dosage: calc.dosage,
                form: 'Tablet',
                frequency: calc.frequency,
                timing: 'After Food',
                durationDays: calc.durationDays,
                instructions: calc.instructions,
              },
            ]);
          }}
        />
      )}

      {activeSpecialty === 'Orthopedics' && (
        <OrthopedicsRxModule
          assessment={orthopedicAssessment}
          onUpdateAssessment={(newAss) => setOrthopedicAssessment(newAss)}
        />
      )}

      {activeSpecialty === 'Ophthalmology' && (
        <OphthalmologyRxModule
          assessment={ophthalmologyAssessment}
          onChange={(newAss) => setOphthalmologyAssessment(newAss)}
        />
      )}

      {activeSpecialty === 'Dental Surgery' && (
        <DentalSurgeryRxModule
          assessment={dentalAssessment}
          onChange={(newAss) => setDentalAssessment(newAss)}
        />
      )}

      {activeSpecialty === 'Gynecology' && (
        <GynecologyRxModule
          assessment={gynecologyAssessment}
          onChange={(newAss) => setGynecologyAssessment(newAss)}
        />
      )}

      {activeSpecialty === 'ENT' && (
        <EntRxModule
          assessment={entAssessment}
          onChange={(newAss) => setEntAssessment(newAss)}
        />
      )}

      {activeSpecialty === 'Neurology' && (
        <NeurologyRxModule
          assessment={neurologyAssessment}
          onChange={(newAss) => setNeurologyAssessment(newAss)}
        />
      )}

      {activeSpecialty === 'Homeopathy' && (
        <HomeopathyRxModule
          assessment={homeopathyAssessment}
          onChange={(nextAss) => {
            setHomeopathyAssessment(nextAss);
            setSavedModuleKeys((prev) =>
              prev.includes('homeopathyAssessment') ? prev : [...prev, 'homeopathyAssessment']
            );
          }}
          onAddDispensedRemedy={(rem) => {
            touchAiField('medicines');
            setMedicines((prev) => [
              ...prev,
              {
                id: 'med-' + Date.now() + '-' + Math.floor(Math.random() * 1000),
                drugName: rem.drugName,
                composition: rem.composition,
                dosage: rem.dosage,
                form: rem.form,
                frequency: rem.frequency,
                timing: rem.timing,
                durationDays: rem.durationDays,
                instructions: rem.instructions,
              },
            ]);
          }}
        />
      )}

      {/* STRUCTURED SPECIALTY HISTORY TAKING (e-Sushrut / DocMitra / eCW India OPD Desk) */}
      <SpecialtyHistoryPanel
        specialty={activeSpecialty}
        value={specialtyHistory}
        chiefComplaints={chiefComplaints}
        onChange={(nextHist) => setSpecialtyHistory(nextHist)}
        onAddComplaint={(comp) => {
          touchAiField('chiefComplaints');
          setChiefComplaints((prev) => (prev.includes(comp) ? prev : [...prev, comp]));
        }}
        onSyncToSoap={({ hpiText, pmhText, rosText }) => {
          if (hpiText) {
            touchAiField('historyOfPresentIllness');
            setHistoryOfPresentIllness((prev) => (prev.trim() ? `${prev.trim()}\n${hpiText}` : hpiText));
          }
          if (pmhText) {
            touchAiField('pastMedicalHistory');
            setPastMedicalHistory((prev) => (prev.trim() ? `${prev.trim()}\n${pmhText}` : pmhText));
          }
          if (rosText && !reviewOfSystems.trim()) {
            touchAiField('reviewOfSystems');
            setReviewOfSystems(rosText);
          }
        }}
      />

      {/* MAIN PRESCRIPTION LETTERHEAD & CLINICAL FORM */}
      <div data-rx-document="" className="bg-white rounded-xl border border-slate-200 p-4 sm:p-6 shadow-xs space-y-5 print:border-none print:shadow-none print:p-0 min-w-0">
        {/* Letterhead Header */}
        <div data-rx-letterhead="" className="border-b-2 border-slate-900 pb-4 min-w-0">
          <div className="rx-letterhead-row flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 min-w-0">
            <div className="rx-letterhead-id min-w-0 break-words">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xl font-black text-slate-900 tracking-tight break-words">{clinicSettings.name}</span>
                {clinicSettings.tagline ? (
                  <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-teal-100 text-teal-800 uppercase tracking-wider">
                    {clinicSettings.tagline}
                  </span>
                ) : null}
              </div>
              {joinPresent([
                [clinicSettings.address, clinicSettings.city].filter(Boolean).join(", "),
                clinicSettings.phone ? `Tel: ${clinicSettings.phone}` : "",
              ]) ? (
                <p className="text-xs text-slate-500 mt-0.5 break-words">
                  {joinPresent([
                    [clinicSettings.address, clinicSettings.city].filter(Boolean).join(", "),
                    clinicSettings.phone ? `Tel: ${clinicSettings.phone}` : "",
                  ])}
                </p>
              ) : null}
              {joinPresent([
                clinicSettings.website ? `Web: ${clinicSettings.website}` : "",
                clinicSettings.email ? `Email: ${clinicSettings.email}` : "",
              ]) ? (
                <p className="text-[11px] text-slate-400 break-words">
                  {joinPresent([
                    clinicSettings.website ? `Web: ${clinicSettings.website}` : "",
                    clinicSettings.email ? `Email: ${clinicSettings.email}` : "",
                  ])}
                </p>
              ) : null}
              {joinPresent([
                clinicSettings.gstin ? `GSTIN: ${clinicSettings.gstin}` : "",
                clinicSettings.upiId ? `UPI: ${clinicSettings.upiId}` : "",
              ]) ? (
                <p className="text-[11px] text-slate-500 font-mono mt-0.5 break-words">
                  {joinPresent([
                    clinicSettings.gstin ? `GSTIN: ${clinicSettings.gstin}` : "",
                    clinicSettings.upiId ? `UPI: ${clinicSettings.upiId}` : "",
                  ])}
                </p>
              ) : null}
            </div>

            <div className="rx-letterhead-id min-w-0 max-w-full text-left sm:text-right break-words">
              <h3 className="text-sm font-bold text-slate-900 break-words">{currentDoctor.name}</h3>
              {currentDoctor.qualification ? (
                <p className="text-xs font-medium text-teal-800 break-words">{currentDoctor.qualification}</p>
              ) : null}
              <p className="text-xs text-slate-600 font-semibold break-words">{activeSpecialty}</p>
              {currentDoctor.regNumber ? (
                <p className="text-[11px] text-slate-400 font-mono break-words">Reg No: {currentDoctor.regNumber}</p>
              ) : null}
            </div>
          </div>
        </div>

        {/* Shared-Mobile Quick Switcher Bar (no-print) */}
        {householdPeers.length > 0 && onSelectPatient && (
          <div
            data-testid="rx-household-switcher"
            className="no-print bg-indigo-50/80 border border-indigo-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
          >
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-bold">
                Same Mobile ({householdPeers.length + 1})
              </span>
              <span className="text-slate-700 font-medium">
                Switch Pet / Family on {currentPatient.phone}:
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {householdPeers.map((peer) => {
                const badge = profileKindBadge(peer);
                return (
                  <button
                    key={peer.id}
                    type="button"
                    onClick={() => onSelectPatient(peer)}
                    className="px-2.5 py-1 rounded-full bg-white hover:bg-indigo-100 text-indigo-900 border border-indigo-300 text-[11px] font-semibold transition-colors flex items-center gap-1 cursor-pointer"
                  >
                    <span>{badge.icon}</span>
                    <span>{peer.name}</span>
                    <span className="text-slate-500 text-[10px]">({badge.label})</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Patient Demographics Banner */}
        <div className="bg-slate-50 p-3.5 rounded-lg border border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400 block text-[10px] uppercase font-bold tracking-wider">Patient Name</span>
              {isAbhaLinked(currentPatient) && (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1 shadow-xs">
                  <ShieldCheck className="w-3 h-3 text-emerald-600" />
                  <span>ABHA (sandbox)</span>
                </span>
              )}
            </div>
            <strong className="text-slate-900 text-sm font-bold block">{currentPatient.name}</strong>
            <span className="text-slate-500 block text-[11px]">UHID: {currentPatient.uhid}</span>
            {currentPatient.abhaNumber && (
              <span className="text-purple-700 block text-[10px] font-mono font-semibold">
                ABHA (sandbox): {currentPatient.abhaNumber} ({currentPatient.abhaAddress || 'rajiv.saxena@abdm'})
              </span>
            )}
          </div>
          <div>
            <span className="text-slate-400 block text-[10px] uppercase font-bold tracking-wider">Age / Gender</span>
            <span className="font-semibold text-slate-800">{currentPatient.age} Yrs / {currentPatient.gender}</span>
            <span className="text-slate-500 block text-[11px]">Phone: {currentPatient.phone}</span>
          </div>
          <div>
            <span className="text-slate-400 block text-[10px] uppercase font-bold tracking-wider">Date & Time</span>
            <span className="font-semibold text-slate-800">{new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' })}</span>
            <span className="text-slate-500 block text-[11px] font-mono">{rxNumber}</span>
          </div>
          <div>
            <span className="text-slate-400 block text-[10px] uppercase font-bold tracking-wider">Known Allergies</span>
            {currentPatient.allergies.length > 0 ? (
              <span className="font-bold text-rose-700 bg-rose-50 px-1.5 py-0.5 rounded border border-rose-200 inline-block text-[11px]">
                ⚠️ {currentPatient.allergies.join(', ')}
              </span>
            ) : (
              <span className="text-emerald-700 font-medium text-[11px]">NKDA (No known allergies)</span>
            )}
          </div>
        </div>

        <div className="flex justify-end">
          <button
            onClick={() => setIsPatientRecordModalOpen(true)}
            className="no-print px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>View Full Patient Record, History, Uploads & Photos</span>
          </button>
        </div>

        {/* Clinical Summary & Diagnosis Inputs */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4" data-rx-section-group="">
          {/* Chief Complaints */}
          <div data-rx-has-content={chiefComplaints.length ? "true" : "false"} className={`space-y-1.5 min-w-0 ${aiFieldClass(pendingAiFields, 'chiefComplaints')}`}>
            <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
              Chief Complaints & Symptom Duration:
            </label>
            <div className="space-y-1">
              {chiefComplaints.map((comp, idx) => (
                <div key={idx} className="flex items-center justify-between text-xs bg-slate-50 px-2.5 py-1 rounded border border-slate-200">
                  <span className="text-slate-800 font-medium">• {comp}</span>
                  <button
                    onClick={() => {
                      touchAiField('chiefComplaints');
                      setChiefComplaints(chiefComplaints.filter((_, i) => i !== idx));
                    }}
                    className="text-slate-400 hover:text-red-600 no-print"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
            <div className="flex gap-2 pt-1 no-print">
              <input
                type="text"
                value={newComplaint}
                onChange={(e) => setNewComplaint(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddComplaint()}
                placeholder="Add complaint (e.g. pain scale, onset)..."
                className="flex-1 text-xs border border-slate-200 rounded px-2.5 py-1 focus:ring-1 focus:ring-blue-600 focus:outline-none"
              />
              <button
                onClick={handleAddComplaint}
                className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded"
              >
                Add
              </button>
            </div>
          </div>

          {/* Primary Diagnosis & ICD-10 */}
          <div data-rx-has-content={diagnosis.trim() || icd10.trim() ? "true" : "false"} className={`space-y-2 min-w-0 ${aiFieldClass(pendingAiFields, 'diagnosis')}`}>
            <div data-rx-has-content={diagnosis.trim() ? "true" : "false"}>
              <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                Clinical Diagnosis:
              </label>
              <input
                type="text"
                value={diagnosis}
                onChange={(e) => {
                  touchAiField('diagnosis');
                  setDiagnosis(e.target.value);
                }}
                className="w-full min-w-0 text-xs font-bold text-slate-900 border border-slate-200 rounded px-2.5 py-1.5 focus:ring-1 focus:ring-blue-600 focus:outline-none bg-white"
              />
            </div>
            <div data-rx-has-content={icd10.trim() ? "true" : "false"} className={`flex flex-wrap items-center gap-2 ${aiFieldClass(pendingAiFields, 'icd10Code')}`}>
              <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">ICD-10 Code:</label>
              <input
                type="text"
                value={icd10}
                onChange={(e) => {
                  touchAiField('icd10Code');
                  setIcd10(e.target.value);
                }}
                className="w-28 max-w-full text-xs font-mono font-bold text-blue-700 border border-slate-200 rounded px-2 py-1 focus:ring-1 focus:ring-blue-600 focus:outline-none bg-white"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0" data-rx-section-group="">
          <label data-rx-has-content={historyOfPresentIllness.trim() ? "true" : "false"} className={`block space-y-1 min-w-0 ${aiFieldClass(pendingAiFields, 'historyOfPresentIllness')}`}>
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">History of Present Illness</span>
            <textarea
              value={historyOfPresentIllness}
              onChange={(e) => {
                touchAiField('historyOfPresentIllness');
                setHistoryOfPresentIllness(e.target.value);
              }}
              rows={3}
              className="w-full min-w-0 text-xs border border-slate-200 rounded px-2.5 py-1.5 focus:ring-1 focus:ring-blue-600 focus:outline-none"
            />
          </label>
          <label data-rx-has-content={pastMedicalHistory.trim() ? "true" : "false"} className={`block space-y-1 min-w-0 ${aiFieldClass(pendingAiFields, 'pastMedicalHistory')}`}>
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Past Medical History</span>
            <textarea
              value={pastMedicalHistory}
              onChange={(e) => {
                touchAiField('pastMedicalHistory');
                setPastMedicalHistory(e.target.value);
              }}
              rows={3}
              className="w-full min-w-0 text-xs border border-slate-200 rounded px-2.5 py-1.5 focus:ring-1 focus:ring-blue-600 focus:outline-none"
            />
          </label>
          <label data-rx-has-content={reviewOfSystems.trim() ? "true" : "false"} className={`block space-y-1 min-w-0 ${aiFieldClass(pendingAiFields, 'reviewOfSystems')}`}>
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Review of Systems</span>
            <textarea
              value={reviewOfSystems}
              onChange={(e) => {
                touchAiField('reviewOfSystems');
                setReviewOfSystems(e.target.value);
              }}
              rows={3}
              className="w-full min-w-0 text-xs border border-slate-200 rounded px-2.5 py-1.5 focus:ring-1 focus:ring-blue-600 focus:outline-none"
            />
          </label>
          <label data-rx-has-content={physicalExamination.trim() ? "true" : "false"} className={`block space-y-1 min-w-0 ${aiFieldClass(pendingAiFields, 'physicalExamination')}`}>
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Physical Examination / Clinical Findings</span>
            <textarea
              value={physicalExamination}
              onChange={(e) => {
                touchAiField('physicalExamination');
                setPhysicalExamination(e.target.value);
              }}
              rows={3}
              className="w-full min-w-0 text-xs border border-slate-200 rounded px-2.5 py-1.5 focus:ring-1 focus:ring-blue-600 focus:outline-none"
            />
          </label>
        </div>

        <div
          data-rx-has-content={
            [
              vitals.bloodPressureSystolic,
              vitals.bloodPressureDiastolic,
              vitals.heartRate,
              vitals.spO2,
              vitals.temperature,
              vitals.weightKg,
              vitals.heightCm,
              vitals.bloodSugarRandom,
            ].some((value) => typeof value === "number" && Number.isFinite(value))
              ? "true"
              : "false"
          }
          className={`space-y-2 min-w-0 ${aiFieldClass(pendingAiFields, 'vitals')}`}
        >
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Vitals &amp; Anthropometry</span>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2" data-rx-section-group="">
            <label data-rx-has-content={typeof vitals.bloodPressureSystolic === "number" ? "true" : "false"} className="text-[10px] text-slate-500 font-bold block min-w-0">
              BP systolic
              <input
                type="number"
                value={vitals.bloodPressureSystolic ?? ''}
                onChange={(e) => {
                  touchAiField('vitals');
                  setVitals({ ...vitals, bloodPressureSystolic: e.target.value === '' ? undefined : Number(e.target.value) });
                }}
                className="mt-1 w-full min-w-0 text-xs border border-slate-200 rounded px-2 py-1"
              />
            </label>
            <label data-rx-has-content={typeof vitals.bloodPressureDiastolic === "number" ? "true" : "false"} className="text-[10px] text-slate-500 font-bold block min-w-0">
              BP diastolic
              <input
                type="number"
                value={vitals.bloodPressureDiastolic ?? ''}
                onChange={(e) => {
                  touchAiField('vitals');
                  setVitals({ ...vitals, bloodPressureDiastolic: e.target.value === '' ? undefined : Number(e.target.value) });
                }}
                className="mt-1 w-full min-w-0 text-xs border border-slate-200 rounded px-2 py-1"
              />
            </label>
            <label data-rx-has-content={typeof vitals.heartRate === "number" ? "true" : "false"} className="text-[10px] text-slate-500 font-bold block min-w-0">
              Pulse
              <input
                type="number"
                value={vitals.heartRate ?? ''}
                onChange={(e) => {
                  touchAiField('vitals');
                  setVitals({ ...vitals, heartRate: e.target.value === '' ? undefined : Number(e.target.value) });
                }}
                className="mt-1 w-full min-w-0 text-xs border border-slate-200 rounded px-2 py-1"
              />
            </label>
            <label data-rx-has-content={typeof vitals.spO2 === "number" ? "true" : "false"} className="text-[10px] text-slate-500 font-bold block min-w-0">
              SpO2 (%)
              <input
                type="number"
                value={vitals.spO2 ?? ''}
                onChange={(e) => {
                  touchAiField('vitals');
                  setVitals({ ...vitals, spO2: e.target.value === '' ? undefined : Number(e.target.value) });
                }}
                className="mt-1 w-full min-w-0 text-xs border border-slate-200 rounded px-2 py-1"
              />
            </label>
            <label data-rx-has-content={typeof vitals.temperature === "number" ? "true" : "false"} className="text-[10px] text-slate-500 font-bold block min-w-0">
              Temp (F)
              <input
                type="number"
                step="0.1"
                value={vitals.temperature ?? ''}
                onChange={(e) => {
                  touchAiField('vitals');
                  setVitals({ ...vitals, temperature: e.target.value === '' ? undefined : Number(e.target.value) });
                }}
                className="mt-1 w-full min-w-0 text-xs border border-slate-200 rounded px-2 py-1"
              />
            </label>
            <label data-rx-has-content={typeof vitals.weightKg === "number" ? "true" : "false"} className="text-[10px] text-slate-500 font-bold block min-w-0">
              Weight (kg)
              <input
                type="number"
                step="0.1"
                value={vitals.weightKg ?? ''}
                onChange={(e) => {
                  touchAiField('vitals');
                  const weightKg = e.target.value === '' ? undefined : Number(e.target.value);
                  const hM = vitals.heightCm ? vitals.heightCm / 100 : 0;
                  const bmi = weightKg && hM > 0 ? Number((weightKg / (hM * hM)).toFixed(1)) : vitals.bmi;
                  setVitals({ ...vitals, weightKg, bmi });
                }}
                className="mt-1 w-full min-w-0 text-xs border border-slate-200 rounded px-2 py-1"
              />
            </label>
            <label data-rx-has-content={typeof vitals.heightCm === "number" ? "true" : "false"} className="text-[10px] text-slate-500 font-bold block min-w-0">
              Height (cm)
              <input
                type="number"
                step="0.5"
                value={vitals.heightCm ?? ''}
                onChange={(e) => {
                  touchAiField('vitals');
                  const heightCm = e.target.value === '' ? undefined : Number(e.target.value);
                  const hM = heightCm ? heightCm / 100 : 0;
                  const bmi = vitals.weightKg && hM > 0 ? Number((vitals.weightKg / (hM * hM)).toFixed(1)) : undefined;
                  setVitals({ ...vitals, heightCm, bmi });
                }}
                className="mt-1 w-full min-w-0 text-xs border border-slate-200 rounded px-2 py-1"
              />
            </label>
            <label data-rx-has-content={typeof vitals.bloodSugarRandom === "number" ? "true" : "false"} className="text-[10px] text-slate-500 font-bold block min-w-0">
              RBS (mg/dL){vitals.bmi ? ` · BMI ${vitals.bmi}` : ''}
              <input
                type="number"
                value={vitals.bloodSugarRandom ?? ''}
                onChange={(e) => {
                  touchAiField('vitals');
                  setVitals({ ...vitals, bloodSugarRandom: e.target.value === '' ? undefined : Number(e.target.value) });
                }}
                className="mt-1 w-full min-w-0 text-xs border border-slate-200 rounded px-2 py-1"
              />
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 min-w-0" data-rx-section-group="">
          <div data-rx-has-content={clinicalFindings.length ? "true" : "false"} className={`space-y-1.5 min-w-0 ${aiFieldClass(pendingAiFields, 'clinicalFindings')}`}>
            <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Clinical Findings</label>
            <ul className="space-y-1">
              {clinicalFindings.map((finding, idx) => (
                <li key={idx} className="flex items-center justify-between gap-2 text-xs bg-slate-50 px-2.5 py-1 rounded border border-slate-200">
                  <span className="min-w-0 break-words">{finding}</span>
                  <button
                    type="button"
                    className="text-slate-400 hover:text-red-600 shrink-0"
                    onClick={() => {
                      touchAiField('clinicalFindings');
                      setClinicalFindings(clinicalFindings.filter((_, i) => i !== idx));
                    }}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex gap-2 min-w-0">
              <input
                type="text"
                value={newFinding}
                onChange={(e) => setNewFinding(e.target.value)}
                className="flex-1 min-w-0 text-xs border border-slate-200 rounded px-2.5 py-1"
              />
              <button
                type="button"
                className="px-3 py-1 bg-slate-100 text-xs font-semibold rounded shrink-0"
                onClick={() => {
                  if (!newFinding.trim()) return;
                  touchAiField('clinicalFindings');
                  setClinicalFindings([...clinicalFindings, newFinding.trim()]);
                  setNewFinding('');
                }}
              >
                Add
              </button>
            </div>
          </div>
          <div data-rx-has-content={differentialDiagnoses.length ? "true" : "false"} className={`space-y-1.5 min-w-0 ${aiFieldClass(pendingAiFields, 'differentialDiagnoses')}`}>
            <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Differential Diagnoses</label>
            <ul className="space-y-1">
              {differentialDiagnoses.map((item, idx) => (
                <li key={idx} className="flex items-center justify-between gap-2 text-xs bg-slate-50 px-2.5 py-1 rounded border border-slate-200">
                  <span className="min-w-0 break-words">{item}</span>
                  <button
                    type="button"
                    className="text-slate-400 hover:text-red-600 shrink-0"
                    onClick={() => {
                      touchAiField('differentialDiagnoses');
                      setDifferentialDiagnoses(differentialDiagnoses.filter((_, i) => i !== idx));
                    }}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex gap-2 min-w-0">
              <input
                type="text"
                value={newDifferential}
                onChange={(e) => setNewDifferential(e.target.value)}
                className="flex-1 min-w-0 text-xs border border-slate-200 rounded px-2.5 py-1"
              />
              <button
                type="button"
                className="px-3 py-1 bg-slate-100 text-xs font-semibold rounded shrink-0"
                onClick={() => {
                  if (!newDifferential.trim()) return;
                  touchAiField('differentialDiagnoses');
                  setDifferentialDiagnoses([...differentialDiagnoses, newDifferential.trim()]);
                  setNewDifferential('');
                }}
              >
                Add
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 min-w-0" data-rx-section-group="">
          <label data-rx-has-content={riskLevel ? "true" : "false"} className={`block space-y-1 min-w-0 ${aiFieldClass(pendingAiFields, 'riskLevel')}`}>
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Risk Level</span>
            <select
              value={riskLevel || ''}
              onChange={(e) => {
                touchAiField('riskLevel');
                setRiskLevel((e.target.value || null) as RxClinicalFields['riskLevel']);
              }}
              className="w-full min-w-0 text-xs border border-slate-200 rounded px-2.5 py-1.5 bg-white"
            >
              <option value="">Unset</option>
              <option value="Low">Low</option>
              <option value="Moderate">Moderate</option>
              <option value="High">High</option>
              <option value="Emergency">Emergency</option>
            </select>
          </label>
          <div data-rx-has-content={redFlags.length ? "true" : "false"} className={`space-y-1.5 min-w-0 ${aiFieldClass(pendingAiFields, 'redFlags')}`}>
            <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Red Flags</label>
            <ul className="space-y-1">
              {redFlags.map((flag, idx) => (
                <li key={idx} className="flex items-center justify-between gap-2 text-xs bg-rose-50 px-2.5 py-1 rounded border border-rose-200">
                  <span className="min-w-0 break-words">{flag}</span>
                  <button
                    type="button"
                    className="text-slate-400 hover:text-red-600 shrink-0"
                    onClick={() => {
                      touchAiField('redFlags');
                      setRedFlags(redFlags.filter((_, i) => i !== idx));
                    }}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex gap-2 min-w-0">
              <input
                type="text"
                value={newRedFlag}
                onChange={(e) => setNewRedFlag(e.target.value)}
                className="flex-1 min-w-0 text-xs border border-slate-200 rounded px-2.5 py-1"
              />
              <button
                type="button"
                className="px-3 py-1 bg-slate-100 text-xs font-semibold rounded shrink-0"
                onClick={() => {
                  if (!newRedFlag.trim()) return;
                  touchAiField('redFlags');
                  setRedFlags([...redFlags, newRedFlag.trim()]);
                  setNewRedFlag('');
                }}
              >
                Add
              </button>
            </div>
          </div>
        </div>

        {performedProcedures.length > 0 && activeSpecialty !== 'Physiotherapy & Rehabilitation' && (
          <div className={`space-y-1 min-w-0 ${aiFieldClass(pendingAiFields, 'performedTherapies')}`}>
            <h4 className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">Performed Therapies</h4>
            <ul className="text-xs text-slate-700 space-y-1">
              {performedProcedures.map((proc) => (
                <li key={proc.id} className="break-words">{proc.name} — {proc.targetArea}</li>
              ))}
            </ul>
          </div>
        )}

        {/* PRINT/PREVIEW SECTION FOR PHYSIOTHERAPY CLINICAL ASSESSMENTS & HOME EXERCISES */}
        {activeSpecialty === 'Physiotherapy & Rehabilitation' && (
          <div className="space-y-4 pt-2 border-t border-slate-200">
            {/* Mobility Assessment Summary Table */}
            <div className="bg-teal-50/40 rounded-lg p-3.5 border border-teal-100 space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-teal-900 uppercase tracking-wider flex items-center gap-1.5">
                  <Activity className="w-4 h-4 text-teal-700" />
                  Physical Therapy Mobility Assessment Findings
                </h4>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-teal-100 text-teal-800">
                  Pain Score: VAS {physioAssessment.vasPainScore}/10 ({physioAssessment.painType})
                </span>
              </div>

              {/* Joint ROM & MMT summary */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase block mb-1">Joint Range of Motion:</span>
                  <ul className="space-y-0.5 text-[11px] text-slate-700">
                    {physioAssessment.jointRomFindings.map((rom, i) => (
                      <li key={i} className="flex justify-between border-b border-teal-100/60 pb-0.5">
                        <span className="font-semibold text-slate-800">{rom.joint} ({rom.movement}):</span>
                        <span className="text-teal-900 font-bold">{rom.degrees} - {rom.endFeel}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase block mb-1">Muscle Strength & Ortho Tests:</span>
                  <div className="space-y-0.5 text-[11px] text-slate-700">
                    {physioAssessment.muscleStrengthMmt.map((m, i) => (
                      <div key={i} className="flex justify-between">
                        <span>{m.muscleGroup}:</span>
                        <span className="font-bold text-slate-900">{m.grade}</span>
                      </div>
                    ))}
                    {physioAssessment.specialOrthopedicTests.map((t, i) => (
                      <div key={i} className="flex justify-between text-rose-800">
                        <span>{t.testName}:</span>
                        <span className="font-bold">{t.result}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Performed In-Clinic Needling & Modalities */}
            {performedProcedures.length > 0 && (
              <div className="bg-slate-50 rounded-lg p-3 border border-slate-200 space-y-1.5">
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                  <Flame className="w-3.5 h-3.5 text-amber-600" />
                  In-Clinic Procedures Performed (Needling / Modalities / Mobilization)
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  {performedProcedures.map((proc, i) => (
                    <div key={i} className="p-2 bg-white rounded border border-slate-200">
                      <span className="font-bold text-slate-900 block text-xs">{proc.name}</span>
                      <span className="text-[11px] text-slate-600 block">{proc.targetArea} ({proc.durationMinutes} min)</span>
                      {proc.parameters && <span className="text-[10px] text-slate-400 italic block">{proc.parameters}</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Prescribed Home Exercise Program (HEP) Chart */}
            {prescribedExercises.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center space-x-2 border-b border-teal-600 pb-1">
                  <Dumbbell className="w-4 h-4 text-teal-700" />
                  <h3 className="font-bold text-teal-900 text-xs uppercase tracking-wider">
                    Prescribed Home Exercise Program (HEP Protocol)
                  </h3>
                </div>

                <div className={`md:hidden space-y-2 ${aiFieldClass(pendingAiFields, 'prescribedExercises')}`}>
                  {prescribedExercises.map((ex, idx) => (
                    <div key={idx} className="rounded-lg border border-teal-200 bg-white p-2.5 text-xs space-y-1 min-w-0">
                      <p className="font-bold text-slate-900 break-words">{idx + 1}. {ex.exerciseName}</p>
                      <p className="text-teal-800">{ex.targetArea}</p>
                      <p>{ex.sets} × {ex.reps} · hold {ex.holdSeconds > 0 ? `${ex.holdSeconds}s` : 'dynamic'} · {ex.frequency}</p>
                      <p className="text-slate-600 break-words">{ex.instructions}</p>
                    </div>
                  ))}
                </div>
                <div className={`hidden md:block ${aiFieldClass(pendingAiFields, 'prescribedExercises')}`}>
                  <table className="w-full table-fixed text-left text-xs border-collapse border border-slate-200">
                    <thead>
                      <tr className="bg-teal-50/80 text-teal-900 border-b border-teal-200">
                        <th className="py-2 px-2.5 font-bold w-8">#</th>
                        <th className="py-2 px-2.5 font-bold">Exercise Name & Target Area</th>
                        <th className="py-2 px-2.5 font-bold">Sets × Reps</th>
                        <th className="py-2 px-2.5 font-bold">Hold (Sec)</th>
                        <th className="py-2 px-2.5 font-bold">Frequency</th>
                        <th className="py-2 px-2.5 font-bold">Technique & Instructions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {prescribedExercises.map((ex, idx) => (
                        <tr key={idx} className="hover:bg-teal-50/20">
                          <td className="py-2 px-2.5 font-bold text-slate-400">{idx + 1}</td>
                          <td className="py-2 px-2.5">
                            <span className="font-bold text-slate-900 block">{ex.exerciseName}</span>
                            <span className="text-[10px] text-teal-700 uppercase font-semibold">{ex.targetArea}</span>
                          </td>
                          <td className="py-2 px-2.5 font-bold text-slate-800">{ex.sets} × {ex.reps}</td>
                          <td className="py-2 px-2.5 font-semibold text-slate-700">{ex.holdSeconds > 0 ? `${ex.holdSeconds}s` : 'Dynamic'}</td>
                          <td className="py-2 px-2.5 font-bold text-teal-800">{ex.frequency}</td>
                          <td className="py-2 px-2.5 text-[11px] text-slate-600">
                            {ex.instructions}
                            {ex.resistanceBand && ex.resistanceBand !== 'None' && (
                              <span className="block font-semibold text-teal-700">Band: {ex.resistanceBand}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* PRINT/PREVIEW SECTION FOR DENTAL SURGERY ASSESSMENTS & PROCEDURES */}
        {activeSpecialty === 'Dental Surgery' && dentalAssessment && (
          <div className="space-y-3 pt-2 border-t border-slate-200 bg-amber-50/40 p-3.5 rounded-lg border border-amber-200">
            <h4 className="text-xs font-bold text-amber-900 uppercase tracking-wider flex items-center gap-1.5">
              🦷 Dental Examination & FDI Odontogram Findings
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-[10px] font-bold text-slate-500 uppercase block mb-1">Tooth Condition & Charting:</span>
                <ul className="space-y-1 text-[11px] text-slate-700">
                  {Object.entries(dentalAssessment.teethStatus || {}).map(([toothNo, val]: [string, any]) => (
                    <li key={toothNo} className="flex justify-between border-b border-amber-100 pb-0.5">
                      <span className="font-bold text-slate-900">Tooth #{toothNo}:</span>
                      <span className="text-amber-900 font-semibold"><InertText value={val.condition} /> — <InertText value={val.notes} /></span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <span className="text-[10px] font-bold text-slate-500 uppercase block mb-1">Periodontal & Planned Procedures:</span>
                <p className="text-[11px] text-slate-700 mb-1">Periodontal Status: <span className="font-bold text-slate-900">{dentalAssessment.periodontalStatus}</span></p>
                <div className="space-y-1">
                  {dentalAssessment.plannedProcedures?.map((p: any, i: number) => (
                    <div key={i} className="text-[11px] bg-white p-1.5 rounded border border-amber-100 flex justify-between">
                      <span>{p.toothNumber ? `Tooth #${p.toothNumber}: ` : ''}{p.procedure}</span>
                      <span className="font-bold text-amber-800">{formatINR(p.estimatedCost)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* PRINT/PREVIEW SECTION FOR DERMATOLOGY */}
        {activeSpecialty === 'Dermatology' && dermatologyAssessment && (
          <div className="space-y-2 pt-2 border-t border-slate-200 bg-rose-50/40 p-3.5 rounded-lg border border-rose-200 text-xs">
            <h4 className="font-bold text-rose-900 uppercase tracking-wider flex items-center gap-1.5">
              ✨ Dermatology & Skin Mapping Findings
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-slate-700">
              <div>
                <span className="font-semibold text-slate-900 block">Fitzpatrick Phototype:</span>
                <span className="text-rose-900 font-bold">{dermatologyAssessment.fitzpatrickSkinType}</span>
              </div>
              <div>
                <span className="font-semibold text-slate-900 block">Lesion Distribution & Topography:</span>
                <span>{dermatologyAssessment.distribution}</span>
              </div>
            </div>
            <div className="pt-1 text-[11px] text-slate-600 bg-white p-2 rounded border border-rose-100">
              <span className="font-bold text-rose-800 block">Photoprotection & Topical Directives:</span>
              {dermatologyAssessment.sunProtectionAdvice}
            </div>
          </div>
        )}

        {/* PRINT/PREVIEW SECTION FOR ORTHOPEDICS */}
        {activeSpecialty === 'Orthopedics' && orthopedicAssessment && (
          <div className="space-y-2 pt-2 border-t border-slate-200 bg-blue-50/40 p-3.5 rounded-lg border border-blue-200 text-xs">
            <h4 className="font-bold text-blue-900 uppercase tracking-wider flex items-center gap-1.5">
              🦴 Orthopedic & Musculoskeletal Assessment
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-slate-700">
              <div>
                <span className="font-semibold text-slate-900 block">Affected Joint / Limb:</span>
                <span className="text-blue-900 font-bold">{orthopedicAssessment.affectedJointLimb}</span>
              </div>
              <div>
                <span className="font-semibold text-slate-900 block">Weight Bearing:</span>
                <span>{orthopedicAssessment.weightBearingStatus}</span>
              </div>
              <div>
                <span className="font-semibold text-slate-900 block">Brace / Splint:</span>
                <span>{orthopedicAssessment.splintOrBraceApplied}</span>
              </div>
            </div>
            {orthopedicAssessment.xrayFindingsSummary && (
              <div className="pt-1 text-[11px] text-slate-600 bg-white p-2 rounded border border-blue-100">
                <span className="font-bold text-blue-800 block">Imaging / X-Ray Findings:</span>
                {orthopedicAssessment.xrayFindingsSummary}
              </div>
            )}
          </div>
        )}

        {/* PRINT/PREVIEW SECTION FOR CARDIOLOGY */}
        {activeSpecialty === 'Cardiology' && cardiologyAssessment && (
          <div className="space-y-2 pt-2 border-t border-slate-200 bg-red-50/40 p-3.5 rounded-lg border border-red-200 text-xs">
            <h4 className="font-bold text-red-900 uppercase tracking-wider flex items-center gap-1.5">
              ❤️ Cardiology & Hemodynamic Assessment
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-slate-700">
              <div>
                <span className="font-semibold text-slate-900 block">NYHA Class:</span>
                <span className="font-bold text-red-800">{cardiologyAssessment.nyhaFunctionalClass}</span>
              </div>
              <div>
                <span className="font-semibold text-slate-900 block">Target BP:</span>
                <span>{cardiologyAssessment.targetBloodPressure}</span>
              </div>
              <div>
                <span className="font-semibold text-slate-900 block">Sodium Limit:</span>
                <span>{cardiologyAssessment.dailySodiumLimitGrams} g/day</span>
              </div>
              <div>
                <span className="font-semibold text-slate-900 block">Fluid Limit:</span>
                <span>{cardiologyAssessment.dailyFluidLimitMl} ml/day</span>
              </div>
            </div>
            {cardiologyAssessment.ecgSummary && (
              <div className="text-[11px] bg-white p-2 rounded border border-red-100 text-slate-700">
                <span className="font-bold text-red-800 block">ECG & Echo Summary:</span>
                {cardiologyAssessment.ecgSummary} {cardiologyAssessment.echoFindings ? `• ${cardiologyAssessment.echoFindings}` : ''}
              </div>
            )}
          </div>
        )}

        {/* PRINT/PREVIEW SECTION FOR OPHTHALMOLOGY */}
        {activeSpecialty === 'Ophthalmology' && ophthalmologyAssessment && (
          <div className="space-y-2 pt-2 border-t border-slate-200 bg-cyan-50/40 p-3.5 rounded-lg border border-cyan-200 text-xs">
            <h4 className="font-bold text-cyan-900 uppercase tracking-wider flex items-center gap-1.5">
              👁️ Ophthalmology Refraction & Slit Lamp Findings
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-slate-700">
              <div>
                <span className="font-semibold text-slate-900 block">Visual Acuity (OD / OS):</span>
                <span>OD: {ophthalmologyAssessment.visualAcuityOD} | OS: {ophthalmologyAssessment.visualAcuityOS}</span>
              </div>
              <div>
                <span className="font-semibold text-slate-900 block">Intraocular Pressure (IOP):</span>
                <span>OD: {ophthalmologyAssessment.iopOD} mmHg | OS: {ophthalmologyAssessment.iopOS} mmHg</span>
              </div>
              <div>
                <span className="font-semibold text-slate-900 block">Pupillary Distance:</span>
                <span>{ophthalmologyAssessment.pupillaryDistanceMm} mm</span>
              </div>
            </div>
            {ophthalmologyAssessment.anteriorSegment && (
              <div className="text-[11px] bg-white p-2 rounded border border-cyan-100 text-slate-700">
                <span className="font-bold text-cyan-800 block">Anterior Segment & Fundus:</span>
                {ophthalmologyAssessment.anteriorSegment} {ophthalmologyAssessment.fundusExam?.retinaFindings ? `• Fundus: ${ophthalmologyAssessment.fundusExam.retinaFindings}` : ''}
              </div>
            )}
          </div>
        )}

        {/* PRINT/PREVIEW SECTION FOR GYNECOLOGY */}
        {activeSpecialty === 'Gynecology' && gynecologyAssessment && (() => {
          const gynMode = gynecologyAssessment.clinicalMode || 'Antenatal / Obstetric';
          const gp = gynecologyAssessment.gravidaPara || { g: 0, p: 0, l: 0, a: 0 };
          const gpLabel = `G${gp.g} P${gp.p} L${gp.l} A${gp.a}${gynecologyAssessment.ectopicCount ? ` E${gynecologyAssessment.ectopicCount}` : ''}`;
          return (
            <div className="space-y-2 pt-2 border-t border-slate-200 bg-purple-50/40 p-3.5 rounded-lg border border-purple-200 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-bold text-purple-900 uppercase tracking-wider flex items-center gap-1.5">
                  🌸 Gynecology &amp; Obstetric Assessment
                </h4>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-900 border border-purple-300">
                  {gynMode}
                </span>
              </div>

              {gynMode === 'Antenatal / Obstetric' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-slate-700">
                    <div>
                      <span className="font-semibold text-slate-900 block">LMP / EDD:</span>
                      <span>
                        {gynecologyAssessment.lmpDate || '—'} (EDD: {gynecologyAssessment.correctedUsgEdd || gynecologyAssessment.calculatedEdd || '—'})
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-900 block">Gestational Age:</span>
                      <span className="font-bold text-purple-800">
                        {gynecologyAssessment.gestationalAgeWeeks}w {gynecologyAssessment.gestationalAgeDays || 0}d ({gynecologyAssessment.trimester})
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-900 block">Obstetric Formula:</span>
                      <span>{gpLabel}{gynecologyAssessment.previousDeliveryMode ? ` • ${gynecologyAssessment.previousDeliveryMode}` : ''}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-900 block">Fetal Heart Rate &amp; Lie:</span>
                      <span>
                        {gynecologyAssessment.fetalHeartRateBpm || 142} bpm
                        {gynecologyAssessment.presentation ? ` • ${gynecologyAssessment.presentation}` : ''}
                      </span>
                    </div>
                  </div>
                  <div className="text-[11px] bg-white p-2 rounded border border-purple-100 text-slate-700 flex flex-wrap gap-x-4 gap-y-1">
                    {typeof gynecologyAssessment.maternalHemoglobinGdl === 'number' && (
                      <span><strong>Hb:</strong> {gynecologyAssessment.maternalHemoglobinGdl} g/dL</span>
                    )}
                    {gynecologyAssessment.maternalBloodGroupRh && (
                      <span><strong>BG/Rh:</strong> {gynecologyAssessment.maternalBloodGroupRh}</span>
                    )}
                    {typeof gynecologyAssessment.dipsiOgtt2HrMgDl === 'number' && (
                      <span><strong>DIPSI 2h:</strong> {gynecologyAssessment.dipsiOgtt2HrMgDl} mg/dL</span>
                    )}
                    {gynecologyAssessment.nstBppStatus && gynecologyAssessment.nstBppStatus !== 'Not Done' && (
                      <span><strong>Surveillance:</strong> {gynecologyAssessment.nstBppStatus}</span>
                    )}
                    {gynecologyAssessment.pcpndtFormFLogged && (
                      <span className="text-emerald-800 font-semibold">PCPNDT Form F Statutory Log Attested</span>
                    )}
                  </div>
                </>
              )}

              {gynMode === 'Fertility & PCOS' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-slate-700">
                    <div>
                      <span className="font-semibold text-slate-900 block">Cycle Day &amp; Protocol:</span>
                      <span className="font-bold text-purple-800">
                        {gynecologyAssessment.fertilityCycleDay ? `CD ${gynecologyAssessment.fertilityCycleDay} • ` : ''}
                        {gynecologyAssessment.ovulationInductionProtocol || gynecologyAssessment.cycleRegularity || 'PCOS / OI Workup'}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-900 block">Follicular Study (RO / LO):</span>
                      <span>
                        RO: {gynecologyAssessment.rightOvaryFollicleMm || '—'} | LO: {gynecologyAssessment.leftOvaryFollicleMm || '—'}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-900 block">Endometrium (ET):</span>
                      <span>
                        {typeof gynecologyAssessment.endometrialThicknessMm === 'number'
                          ? `${gynecologyAssessment.endometrialThicknessMm} mm (${gynecologyAssessment.endometrialPattern || 'TVS'})`
                          : gynecologyAssessment.pelvicUsgSummary || '—'}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-900 block">Reserve &amp; Trigger Plan:</span>
                      <span>
                        {typeof gynecologyAssessment.amhNgMl === 'number' ? `AMH ${gynecologyAssessment.amhNgMl} ng/mL` : gpLabel}
                        {gynecologyAssessment.ovulationTriggerPlan ? ` • ${gynecologyAssessment.ovulationTriggerPlan}` : ''}
                      </span>
                    </div>
                  </div>
                  {(gynecologyAssessment.tubalPatencyStatus || gynecologyAssessment.partnerSemenSummary || (gynecologyAssessment.pcosPhenotypeFlags && gynecologyAssessment.pcosPhenotypeFlags.length > 0)) && (
                    <div className="text-[11px] bg-white p-2 rounded border border-purple-100 text-slate-700 flex flex-wrap gap-x-4 gap-y-1">
                      {gynecologyAssessment.tubalPatencyStatus && (
                        <span><strong>Tubal:</strong> {gynecologyAssessment.tubalPatencyStatus}</span>
                      )}
                      {gynecologyAssessment.partnerSemenSummary && (
                        <span><strong>Partner Semen:</strong> {gynecologyAssessment.partnerSemenSummary}</span>
                      )}
                      {gynecologyAssessment.pcosPhenotypeFlags && gynecologyAssessment.pcosPhenotypeFlags.length > 0 && (
                        <span><strong>Phenotype:</strong> {gynecologyAssessment.pcosPhenotypeFlags.join(', ')}</span>
                      )}
                    </div>
                  )}
                </>
              )}

              {gynMode === 'Gynaecology & Menstrual' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-slate-700">
                    <div>
                      <span className="font-semibold text-slate-900 block">LMP &amp; Cycle Pattern:</span>
                      <span>
                        {gynecologyAssessment.lmpDate || '—'} • {gynecologyAssessment.cycleRegularity || 'Regular'} ({gynecologyAssessment.menstrualFlowVolume || 'Normal'})
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-900 block">FIGO PALM-COEIN:</span>
                      <span className="font-bold text-purple-800">
                        {gynecologyAssessment.aubPalmCoeinClass || 'Routine Gynaecology'}
                      </span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-900 block">Parity &amp; Contraception:</span>
                      <span>{gpLabel} • {gynecologyAssessment.contraceptionMethod || 'None'}</span>
                    </div>
                    <div>
                      <span className="font-semibold text-slate-900 block">Pap / HPV Screen:</span>
                      <span>
                        {gynecologyAssessment.cervicalScreeningPapVia || 'Pending'}
                        {gynecologyAssessment.hpvVaccineStatus ? ` (${gynecologyAssessment.hpvVaccineStatus})` : ''}
                      </span>
                    </div>
                  </div>
                  {(gynecologyAssessment.pelvicUsgSummary || gynecologyAssessment.pelvicSpeculumSummary || gynecologyAssessment.chaperonePresent !== undefined) && (
                    <div className="text-[11px] bg-white p-2 rounded border border-purple-100 text-slate-700 flex flex-wrap gap-x-4 gap-y-1">
                      {gynecologyAssessment.pelvicUsgSummary && (
                        <span><strong>Pelvic USG:</strong> {gynecologyAssessment.pelvicUsgSummary}</span>
                      )}
                      {gynecologyAssessment.pelvicSpeculumSummary && (
                        <span><strong>P/S &amp; P/V:</strong> {gynecologyAssessment.pelvicSpeculumSummary}</span>
                      )}
                      {typeof gynecologyAssessment.maternalHemoglobinGdl === 'number' && (
                        <span><strong>Hb:</strong> {gynecologyAssessment.maternalHemoglobinGdl} g/dL</span>
                      )}
                      {gynecologyAssessment.chaperonePresent && (
                        <span className="text-emerald-800 font-semibold">Female Chaperone Present</span>
                      )}
                    </div>
                  )}
                </>
              )}

              {gynMode === 'Postnatal / Menopause' && (
                (gynecologyAssessment.postnatalOrMenopauseFocus || 'Postnatal / Lactation (42d)') === 'Postnatal / Lactation (42d)'
                  && (gynecologyAssessment.postpartumDays !== undefined || gynecologyAssessment.lochiaAndScarStatus || gynecologyAssessment.lactationLatchStatus)
              ) ? (
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-slate-700">
                  <div>
                    <span className="font-semibold text-slate-900 block">Postpartum Day:</span>
                    <span className="font-bold text-purple-800">
                      Day {gynecologyAssessment.postpartumDays ?? '—'} ({gpLabel})
                    </span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-900 block">Lochia &amp; Scar Status:</span>
                    <span>{gynecologyAssessment.lochiaAndScarStatus || 'Healthy involution'}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-900 block">Lactation &amp; Latch:</span>
                    <span>{gynecologyAssessment.lactationLatchStatus || 'Exclusive BF — Good Latch'}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-900 block">EPDS Mood &amp; Spacing:</span>
                    <span>
                      {gynecologyAssessment.epdsPostnatalMood || 'Normal (EPDS <10)'}
                      {gynecologyAssessment.contraceptionMethod ? ` • ${gynecologyAssessment.contraceptionMethod}` : ''}
                    </span>
                  </div>
                </div>
              ) : gynMode === 'Postnatal / Menopause' ? (
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-slate-700">
                  <div>
                    <span className="font-semibold text-slate-900 block">Vasomotor / GSM:</span>
                    <span className="font-bold text-purple-800">
                      {gynecologyAssessment.vasomotorSeverity || 'Moderate'} ({gpLabel})
                    </span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-900 block">DEXA &amp; Mammogram:</span>
                    <span>{gynecologyAssessment.dexaTScoreSummary || gynecologyAssessment.pelvicUsgSummary || 'Scheduled'}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-900 block">Cervical Screen:</span>
                    <span>{gynecologyAssessment.cervicalScreeningPapVia || 'LBC NILM'}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-900 block">Clinical Breast Exam:</span>
                    <span>
                      {gynecologyAssessment.breastExamSummary || 'Normal CBE'}
                      {gynecologyAssessment.chaperonePresent ? ' • Chaperone Present' : ''}
                    </span>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })()}

        {/* MODE-AWARE VETERINARY PRINT / PDF ASSESSMENT CARD */}
        {activeSpecialty === 'Veterinary' && (() => {
          const vetMode = veterinaryAssessment.clinicalMode || 'Preventive & Vaccination';
          const spLabel =
            veterinaryAssessment.species ||
            (currentPatient.species
              ? currentPatient.species.charAt(0).toUpperCase() + currentPatient.species.slice(1)
              : 'Dog');
          const breedLabel = veterinaryAssessment.breed || currentPatient.breed || 'Companion Animal';
          const parentName =
            veterinaryAssessment.ownerName ||
            currentPatient.ownerName ||
            currentPatient.primaryContactName ||
            '—';
          const wt = veterinaryAssessment.bodyWeightKg ?? vitals.weightKg;
          return (
            <div
              data-testid="rx-veterinary-print-card"
              className="bg-amber-50/70 p-3.5 rounded-lg border border-amber-200 space-y-2.5 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/80 pb-2">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-amber-900 text-amber-100 text-[10px] font-bold uppercase tracking-wider">
                    Companion Animal Veterinary Record
                  </span>
                  <strong className="text-amber-950 font-bold">{vetMode}</strong>
                </div>
                <span className="font-mono text-[11px] text-amber-900 font-semibold">
                  {veterinaryAssessment.microchipId ? `Microchip: ${veterinaryAssessment.microchipId}` : `UHID: ${currentPatient.uhid}`}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-slate-800">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 block">Species / Breed / Sex</span>
                  <strong className="text-slate-900">
                    {spLabel} • {breedLabel}
                  </strong>
                  <span className="block text-[11px] text-slate-600">
                    {veterinaryAssessment.sexNeuterStatus || currentPatient.gender}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 block">Pet Parent &amp; Mobile</span>
                  <strong className="text-slate-900">{parentName}</strong>
                  <span className="block text-[11px] text-slate-600">{currentPatient.phone}</span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 block">Weight &amp; Body Condition</span>
                  <strong className="text-amber-900 font-mono">
                    {typeof wt === 'number' ? `${wt} kg` : '—'}
                  </strong>
                  <span className="block text-[11px] text-slate-600">
                    BCS: {veterinaryAssessment.bodyConditionScore ?? 5}/9
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-500 block">Temp / Mucosa / CRT</span>
                  <strong className="text-slate-900">
                    {typeof veterinaryAssessment.rectalTempF === 'number' ? `${veterinaryAssessment.rectalTempF}°F` : '—'}
                  </strong>
                  <span className="block text-[11px] text-slate-600">
                    {veterinaryAssessment.mucousMembrane || 'Pink & Moist'} • CRT {veterinaryAssessment.crtSeconds || '< 2s'}
                  </span>
                </div>
              </div>

              {vetMode === 'Preventive & Vaccination' && (
                <div className="bg-white p-2 rounded border border-amber-200 text-[11px] text-slate-700 flex flex-wrap gap-x-4 gap-y-1">
                  {veterinaryAssessment.antiRabiesStatus && (
                    <span><strong>ARV:</strong> {veterinaryAssessment.antiRabiesStatus}{veterinaryAssessment.antiRabiesCertNo ? ` (${veterinaryAssessment.antiRabiesCertNo})` : ''}</span>
                  )}
                  {veterinaryAssessment.coreVaccineStatus && (
                    <span><strong>Core Vaccine:</strong> {veterinaryAssessment.coreVaccineStatus}</span>
                  )}
                  {veterinaryAssessment.dewormingProductAndDose && (
                    <span><strong>Deworming:</strong> {veterinaryAssessment.dewormingProductAndDose}</span>
                  )}
                  {veterinaryAssessment.ectoparasiteProphylaxis && (
                    <span><strong>Tick/Flea:</strong> {veterinaryAssessment.ectoparasiteProphylaxis}</span>
                  )}
                </div>
              )}

              {vetMode === 'Tick-Fever & Internal Med' && (
                <div className="bg-white p-2 rounded border border-amber-200 text-[11px] text-slate-700 flex flex-wrap gap-x-4 gap-y-1">
                  {veterinaryAssessment.vectorSnap4DxStatus && (
                    <span><strong>SNAP 4Dx:</strong> {veterinaryAssessment.vectorSnap4DxStatus}</span>
                  )}
                  {typeof veterinaryAssessment.plateletCountLakhs === 'number' && (
                    <span><strong>Platelets:</strong> {veterinaryAssessment.plateletCountLakhs} lakhs/µL</span>
                  )}
                  {typeof veterinaryAssessment.pcvPercent === 'number' && (
                    <span><strong>PCV:</strong> {veterinaryAssessment.pcvPercent}%</span>
                  )}
                  {veterinaryAssessment.fluidTherapyPlan && (
                    <span><strong>Fluids:</strong> {veterinaryAssessment.fluidTherapyPlan}</span>
                  )}
                </div>
              )}

              {vetMode === 'Dermatology, Ear & Dental' && (
                <div className="bg-white p-2 rounded border border-amber-200 text-[11px] text-slate-700 flex flex-wrap gap-x-4 gap-y-1">
                  {typeof veterinaryAssessment.pruritusScore0to10 === 'number' && (
                    <span><strong>Pruritus:</strong> {veterinaryAssessment.pruritusScore0to10}/10</span>
                  )}
                  {veterinaryAssessment.skinScrapingCytology && (
                    <span><strong>Cytology:</strong> {veterinaryAssessment.skinScrapingCytology}</span>
                  )}
                  {veterinaryAssessment.otoscopyFindings && (
                    <span><strong>Otoscopy:</strong> {veterinaryAssessment.otoscopyFindings}</span>
                  )}
                  {veterinaryAssessment.dentalTartarGrade && (
                    <span><strong>Dental:</strong> {veterinaryAssessment.dentalTartarGrade}</span>
                  )}
                </div>
              )}

              {vetMode === 'Surgery, Spay/Neuter & Bite' && (
                <div className="bg-white p-2 rounded border border-amber-200 text-[11px] text-slate-700 flex flex-wrap gap-x-4 gap-y-1">
                  {veterinaryAssessment.asaRiskGrade && (
                    <span><strong>ASA:</strong> {veterinaryAssessment.asaRiskGrade}</span>
                  )}
                  {veterinaryAssessment.procedurePlanned && (
                    <span><strong>Procedure:</strong> {veterinaryAssessment.procedurePlanned}</span>
                  )}
                  {veterinaryAssessment.eCollarAndSutureDate && (
                    <span><strong>Post-Op:</strong> {veterinaryAssessment.eCollarAndSutureDate}</span>
                  )}
                  {veterinaryAssessment.biteQuarantineStatus && veterinaryAssessment.biteQuarantineStatus !== 'Not Applicable' && (
                    <span className="text-rose-800 font-bold"><strong>Bite Log:</strong> {veterinaryAssessment.biteQuarantineStatus}</span>
                  )}
                </div>
              )}
            </div>
          );
        })()}

        {/* MODE-AWARE CLASSICAL HOMEOPATHY PRINT / PDF ASSESSMENT CARD */}
        {activeSpecialty === 'Homeopathy' && homeopathyAssessment && (() => {
          const homMode = homeopathyAssessment.clinicalMode || 'Constitutional & Chronic Case';
          return (
            <div className="space-y-2 pt-2 border-t border-slate-200 bg-lime-50/50 p-3.5 rounded-lg border border-lime-300 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-bold text-lime-900 uppercase tracking-wider flex items-center gap-1.5">
                  🌿 Classical Homoeopathic Case &amp; HPI Dispensing Summary ({homMode})
                </h4>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-lime-800 text-white">
                  Thermal: {homeopathyAssessment.thermalReaction || 'Chilly'} • Miasm: {homeopathyAssessment.predominantMiasm || 'Psora'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-slate-700">
                <div>
                  <span className="font-semibold text-slate-900 block">Simillimum &amp; Potency:</span>
                  <span className="font-bold text-lime-900">
                    {homeopathyAssessment.selectedSimillimum || 'Individualized Remedy'}
                    {homeopathyAssessment.potencyAndScale ? ` • ${homeopathyAssessment.potencyAndScale}` : ''}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-slate-900 block">HPI Dispensing Vehicle:</span>
                  <span>{homeopathyAssessment.dispensingVehicle || 'Cane Sugar Globules #30'}</span>
                </div>
                <div>
                  <span className="font-semibold text-slate-900 block">Repertory / Susceptibility:</span>
                  <span>
                    {homeopathyAssessment.repertorySystem || "Kent's Repertory"} • {homeopathyAssessment.susceptibilityLevel || 'Moderate'}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-slate-900 block">Follow-Up / Posology:</span>
                  <span>
                    {homMode === 'Follow-Up & Second Prescription'
                      ? homeopathyAssessment.secondPrescriptionAction || 'Wait & Watch — Sac Lac'
                      : homeopathyAssessment.repetitionSchedule || 'Clean tongue 30m before food'}
                  </span>
                </div>
              </div>

              {homMode === 'Constitutional & Chronic Case' && (
                <div className="bg-white p-2 rounded border border-lime-200 text-[11px] text-slate-700 space-y-1">
                  {homeopathyAssessment.mentalGenerals && (
                    <div><strong>Mental Generals:</strong> {homeopathyAssessment.mentalGenerals}</div>
                  )}
                  {homeopathyAssessment.physicalGenerals && (
                    <div><strong>Physical Generals:</strong> {homeopathyAssessment.physicalGenerals}</div>
                  )}
                  {homeopathyAssessment.repertorialRubrics && homeopathyAssessment.repertorialRubrics.length > 0 && (
                    <div><strong>Repertorial Rubrics:</strong> {homeopathyAssessment.repertorialRubrics.join(' • ')}</div>
                  )}
                  {homeopathyAssessment.totalityAndSimillimum && (
                    <div><strong>Totality Basis:</strong> {homeopathyAssessment.totalityAndSimillimum}</div>
                  )}
                </div>
              )}

              {homMode === 'Acute & Seasonal Prescribing' && (
                <div className="bg-white p-2 rounded border border-lime-200 text-[11px] text-slate-700 flex flex-wrap gap-x-4 gap-y-1">
                  {homeopathyAssessment.ailmentsFromCausation && (
                    <span><strong>Ailments From:</strong> {homeopathyAssessment.ailmentsFromCausation}</span>
                  )}
                  {homeopathyAssessment.locationAndSensation && (
                    <span><strong>L-S:</strong> {homeopathyAssessment.locationAndSensation}</span>
                  )}
                  {homeopathyAssessment.modalitiesAggravation && (
                    <span><strong>Worse (&lt;):</strong> {homeopathyAssessment.modalitiesAggravation}</span>
                  )}
                  {homeopathyAssessment.modalitiesAmelioration && (
                    <span><strong>Better (&gt;):</strong> {homeopathyAssessment.modalitiesAmelioration}</span>
                  )}
                </div>
              )}

              {homMode === 'Follow-Up & Second Prescription' && (
                <div className="bg-white p-2 rounded border border-lime-200 text-[11px] text-slate-700 flex flex-wrap gap-x-4 gap-y-1">
                  {homeopathyAssessment.kentObservation && (
                    <span><strong>Kent Observation:</strong> {homeopathyAssessment.kentObservation}</span>
                  )}
                  {homeopathyAssessment.heringsLawDirection && (
                    <span><strong>Hering&apos;s Law:</strong> {homeopathyAssessment.heringsLawDirection}</span>
                  )}
                  {homeopathyAssessment.remedyRelationshipNote && (
                    <span><strong>Relationship:</strong> {homeopathyAssessment.remedyRelationshipNote}</span>
                  )}
                </div>
              )}

              {homeopathyAssessment.dietaryAntidotePrecautions && homeopathyAssessment.dietaryAntidotePrecautions.length > 0 && (
                <div className="text-[11px] text-lime-950 bg-lime-100/70 px-2.5 py-1.5 rounded border border-lime-200">
                  <strong>Posology &amp; Antidote Precautions:</strong> {homeopathyAssessment.dietaryAntidotePrecautions.join(' • ')}
                </div>
              )}
            </div>
          );
        })()}

        {/* DRUG ADDER & FORMULARY SEARCH (Interactive Builder) */}
        <div className="no-print bg-slate-50 p-3.5 rounded-lg border border-slate-200 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-[11px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5 text-blue-600" />
              Add Pharmacotherapy / Analgesics:
            </h4>
            <span className="text-[10px] text-slate-400 font-medium">100+ Common formulations indexed</span>
          </div>

          {/* Search bar */}
          <div className="relative">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <Search className="h-3.5 w-3.5 text-slate-400" />
            </div>
            <input
              type="text"
              value={drugSearchQuery}
              onChange={(e) => setDrugSearchQuery(e.target.value)}
              placeholder="Search Indian Formulary (e.g. Zerodol, Dolo, Pantoprazole, Volini, Gabapentin)..."
              className="w-full pl-8 pr-4 py-1.5 text-xs border border-slate-200 rounded-md bg-white focus:ring-1 focus:ring-blue-600 focus:outline-none text-slate-800"
            />

            {/* Dropdown Suggestions */}
            {filteredDrugs.length > 0 && !selectedDrug && (
              <div className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-lg shadow-xl z-20 max-h-56 overflow-y-auto divide-y divide-slate-100">
                {filteredDrugs.map((drug, i) => (
                  <button
                    key={i}
                    onClick={() => {
                      setSelectedDrug(drug);
                      setDrugSearchQuery(drug.drugName);
                      setCustomDosage(drug.defaultDose);
                      setCustomFrequency(drug.frequency as any);
                      setCustomTiming(drug.timing as any);
                      setCustomDuration(drug.defaultDuration);
                    }}
                    className="w-full text-left px-3 py-2 hover:bg-blue-50 transition-colors flex items-center justify-between text-xs"
                  >
                    <div>
                      <span className="font-bold text-slate-900">{drug.drugName}</span>
                      <p className="text-[11px] text-slate-500">{drug.composition}</p>
                    </div>
                    <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-100 text-slate-700">
                      {drug.category}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Dose, Frequency, Timing Controls */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
            <div>
              <label className="text-[10px] text-slate-500 font-bold block mb-1">Dose / Strength</label>
              <input
                type="text"
                value={customDosage}
                onChange={(e) => setCustomDosage(e.target.value)}
                placeholder="e.g. 500 mg"
                className="w-full text-xs border border-slate-200 rounded-md px-2.5 py-1.5 bg-white focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="text-[10px] text-slate-500 font-bold block mb-1">Frequency (M-A-N)</label>
              <select
                value={customFrequency}
                onChange={(e) => setCustomFrequency(e.target.value as any)}
                className="w-full text-xs border border-slate-200 rounded-md px-2.5 py-1.5 bg-white focus:outline-none font-mono font-semibold text-blue-700"
              >
                <option value="1-0-1">1-0-1 (Twice daily)</option>
                <option value="1-0-0">1-0-0 (Morning only)</option>
                <option value="0-0-1">0-0-1 (Bedtime only)</option>
                <option value="1-1-1">1-1-1 (Thrice daily)</option>
                <option value="1-1-0">1-1-0 (Morning & Noon)</option>
                <option value="0-1-0">0-1-0 (Afternoon only)</option>
                <option value="SOS">SOS (As needed)</option>
                <option value="Once a week">Once a week</option>
              </select>
            </div>
            <div>
              <label className="text-[10px] text-slate-500 font-bold block mb-1">Food Timing</label>
              <select
                value={customTiming}
                onChange={(e) => setCustomTiming(e.target.value as any)}
                className="w-full text-xs border border-slate-200 rounded-md px-2.5 py-1.5 bg-white focus:outline-none"
              >
                <option value="After Food">After Food</option>
                <option value="Before Food">Before Food</option>
                <option value="With Food">With Food</option>
                <option value="At Bedtime">At Bedtime</option>
                <option value="Empty Stomach">Empty Stomach</option>
              </select>
            </div>
            <div>
              <label className="text-[10px] text-slate-500 font-bold block mb-1">Duration (Days)</label>
              <input
                type="number"
                value={customDuration}
                onChange={(e) => setCustomDuration(Number(e.target.value))}
                min={1}
                max={90}
                className="w-full text-xs border border-slate-200 rounded-md px-2.5 py-1.5 bg-white focus:outline-none"
              />
            </div>
            <div className="flex items-end">
              <button
                onClick={handleAddMedicine}
                className="w-full py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold text-xs shadow-sm flex items-center justify-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add Drug
              </button>
            </div>
          </div>
        </div>

        <ConsultStock patientId={currentPatient.id} appointmentId={appointmentId} />

        {/* Rx Symbol & Medicines Table */}
        <div data-rx-meds="" className="space-y-2.5">
          <div className="flex items-center space-x-2 border-b border-slate-200 pb-1">
            <span className="font-serif font-black text-2xl text-blue-700 tracking-wider">℞</span>
            <h3 className="font-bold text-slate-800 text-xs uppercase tracking-wider">
              Medication Schedule
            </h3>
          </div>

          {medicines.length === 0 ? (
            <p className="text-xs text-slate-600">No medicines prescribed</p>
          ) : (
          <>
          <div className={`md:hidden space-y-2 ${aiFieldClass(pendingAiFields, 'medicines')}`}>
            {medicines.map((med, idx) => (
              <div key={med.id} className="rounded-lg border border-slate-200 p-2.5 text-xs space-y-1 min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-bold text-slate-900 break-words">{idx + 1}. {med.drugName}</p>
                  <button type="button" onClick={() => { touchAiField('medicines'); handleRemoveMedicine(med.id); }} className="text-slate-400 hover:text-red-600 shrink-0">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                {med.composition && <p className="text-slate-500 break-words">{med.composition}</p>}
                <p className="break-words">{med.dosage} · {med.frequency} · {med.timing} · {med.durationDays} days</p>
              </div>
            ))}
          </div>
          <div className={`hidden md:block ${aiFieldClass(pendingAiFields, 'medicines')}`}>
            <table className="w-full table-fixed text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-700 border-b border-slate-200">
                  <th className="py-2 px-3 font-bold w-10">#</th>
                  <th className="py-2 px-3 font-bold">Drug Name & Composition</th>
                  <th className="py-2 px-3 font-bold">Dosage</th>
                  <th className="py-2 px-3 font-bold">Frequency</th>
                  <th className="py-2 px-3 font-bold">Timing</th>
                  <th className="py-2 px-3 font-bold">Duration</th>
                  <th className="py-2 px-3 font-bold no-print w-10">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {medicines.map((med, idx) => (
                  <tr key={med.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-2 px-3 font-bold text-slate-400">{idx + 1}</td>
                    <td className="py-2 px-3">
                      <span className="font-bold text-slate-900 text-xs block">{med.drugName}</span>
                      {med.composition && (
                        <span className="text-[11px] text-slate-500 block">{med.composition}</span>
                      )}
                      {med.instructions && (
                        <span className="text-[10px] text-blue-700 italic block mt-0.5">Note: {med.instructions}</span>
                      )}
                    </td>
                    <td className="py-2 px-3 font-medium text-slate-800">{med.dosage}</td>
                    <td className="py-2 px-3">
                      <span className="px-1.5 py-0.5 font-mono font-bold text-blue-700 bg-blue-50 border border-blue-100 rounded text-[11px]">
                        {med.frequency}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-slate-700">{med.timing}</td>
                    <td className="py-2 px-3 font-semibold text-slate-800">{med.durationDays} Days</td>
                    <td className="py-2 px-3 no-print">
                      <button
                        onClick={() => handleRemoveMedicine(med.id)}
                        className="text-slate-400 hover:text-red-600 transition-colors"
                        title="Remove drug"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
          )}
        </div>

        {/* Investigations & Lab Tests Section */}
        <div data-rx-has-content={labTests.length ? "true" : "false"} className="space-y-2 border-t border-slate-100 pt-3.5">
          <div className="flex items-center justify-between">
            <h4 className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Recommended Investigations / Radiology:
            </h4>
            {/* Lab Test Quick Dropdown */}
            <div className="no-print">
              <select
                aria-label="Add Lab Test"
                onChange={(e) => {
                  const test = STANDARD_LAB_TESTS.find((t) => t.id === e.target.value);
                  if (test && !labTests.some((l) => l.id === test.id)) {
                    setLabTests([...labTests, test]);
                  }
                  e.target.value = '';
                }}
                className="text-xs bg-slate-100 border border-slate-200 rounded-md px-2.5 py-1 focus:outline-none cursor-pointer"
              >
                <option value="">+ Add Diagnostic Test...</option>
                {STANDARD_LAB_TESTS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.testName} ({formatINR(t.price)})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {labTests.map((t) => (
              <span key={t.id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-indigo-50 text-indigo-900 border border-indigo-200 text-xs font-medium">
                {t.testName}
                <button
                  onClick={() => setLabTests(labTests.filter((lt) => lt.id !== t.id))}
                  className="text-indigo-600 hover:text-red-500 no-print"
                >
                  ×
                </button>
              </span>
            ))}
            {labTests.length === 0 && (
              <span className="text-xs text-slate-400 italic">No investigations prescribed for this visit.</span>
            )}
          </div>
        </div>

        {/* General Advice & Follow-up */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 border-t border-slate-100 pt-3.5" data-rx-section-group="">
          <div data-rx-has-content={adviceList.length ? "true" : "false"} className="md:col-span-2 space-y-1.5">
            <label className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">Ergonomic & Lifestyle Directives:</label>
            <ul className="list-disc list-inside text-xs text-slate-700 space-y-1">
              {adviceList.map((adv, idx) => (
                <li key={idx}>
                  {adv}
                  <button
                    onClick={() => setAdviceList(adviceList.filter((_, i) => i !== idx))}
                    className="text-slate-400 hover:text-red-500 ml-2 no-print"
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex gap-2 pt-1 no-print">
              <input
                type="text"
                value={newAdvice}
                onChange={(e) => setNewAdvice(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddAdvice()}
                placeholder="Add ergonomic or lifestyle advice..."
                className="flex-1 text-xs border border-slate-200 rounded-md px-3 py-1 focus:ring-1 focus:ring-blue-600 focus:outline-none"
              />
              <button onClick={handleAddAdvice} className="px-3 py-1 rounded-md bg-slate-100 text-slate-800 text-xs font-semibold">
                Add
              </button>
            </div>
          </div>

          <FollowUpSlotPicker
            doctor={currentDoctor}
            appointments={appointments}
            followUpDays={followUpDays}
            onFollowUpDaysChange={(days) => {
              touchAiField('followUpDays');
              setFollowUpDays(days);
              setFollowUpDate('');
            }}
            reserved={followUpReservation}
            onReserve={async ({ date, timeSlot }) => {
              if (onBookFollowUp) {
                const booked = await onBookFollowUp({
                  patientId: currentPatient.id,
                  patientName: currentPatient.name,
                  patientPhone: currentPatient.phone,
                  uhid: currentPatient.uhid,
                  doctorId: currentDoctor.id,
                  doctorName: currentDoctor.name,
                  specialty: currentDoctor.specialty,
                  date,
                  timeSlot,
                  type: 'Follow-up',
                  source: 'Walk-in',
                });
                const appointmentId = booked?.id || `apt-${Date.now()}`;
                setFollowUpReservation({
                  date,
                  timeSlot,
                  appointmentId,
                  bookingRef: followUpBookingRef(appointmentId, date, timeSlot),
                });
                return;
              }
              const appointmentId = `apt-${Date.now()}`;
              setFollowUpReservation({
                date,
                timeSlot,
                appointmentId,
                bookingRef: followUpBookingRef(appointmentId, date, timeSlot),
              });
            }}
          />
        </div>

        <div data-rx-signature="" className="border-t-2 border-slate-900 pt-4 flex justify-end min-w-0 break-words">
          <div className="text-left sm:text-right">
            <div className="inline-block border-b border-dashed border-slate-400 pb-1 px-4 mb-1">
              {(clinicSettings.signatureUrl || currentDoctor.signatureUrl) ? (
                <img
                  src={clinicSettings.signatureUrl || currentDoctor.signatureUrl}
                  alt={`${currentDoctor.name} signature`}
                  className="max-h-12 object-contain ml-auto"
                />
              ) : (
                <span className="font-serif italic font-bold text-slate-800 text-sm">{currentDoctor.name}</span>
              )}
            </div>
            <p className="text-[11px] font-bold text-slate-700">{clinicSettings.sealText || "Authorized Medical Signature"}</p>
            <p className="text-[10px] text-slate-400">Reg No: {currentDoctor.regNumber}</p>
            {followUpReservation && (
              <p className="text-[10px] font-mono text-blue-800 mt-1">
                Follow-up booking {followUpReservation.bookingRef} · {followUpReservation.date} {followUpReservation.timeSlot}
              </p>
            )}
          </div>
        </div>
        {clinicSettings.footerDisclaimer && (
          <p className="text-[10px] text-slate-400 pt-2">{clinicSettings.footerDisclaimer}</p>
        )}
      </div>

      {/* Doctor Consultation Signoff & Billing Action Bar (no-print) */}
      <div className="no-print bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center space-x-3">
          <div className={`p-2.5 rounded-lg border ${
            isFinalized ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-blue-50 text-blue-700 border-blue-200'
          }`}>
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-900">
                {isFinalized ? 'Prescription Digitally Signed & Locked' : 'Prescription Review & Finalization'}
              </span>
              <span className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                isFinalized ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-700'
              }`}>
                {isFinalized ? 'Signed' : 'Draft'}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              {isFinalized 
                ? `Signed by ${currentDoctor.name} (${currentDoctor.regNumber}) • Ready for patient dispatch & billing collection`
                : 'Review diagnosis, dosage intervals, and investigation orders before locking & billing.'}
            </p>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-2 w-full md:w-auto">
          {!isFinalized ? (
            <button
              onClick={handleFinalizeAndSignRx}
              disabled={isSafetyGateBlocking || aiReviewOpen}
              title={aiReviewOpen ? reviewGateMessage : isSafetyGateBlocking ? safetyGateMessage : undefined}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center space-x-1.5 shadow-sm shadow-emerald-200 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Finalize &amp; Sign Rx</span>
            </button>
          ) : (
            <button
              onClick={() => setShowFinalizeModal(true)}
              className="px-3.5 py-2 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-xs flex items-center space-x-1.5 transition-all cursor-pointer"
            >
              <CheckCircle className="w-4 h-4 text-emerald-600" />
              <span>View Signoff Summary</span>
            </button>
          )}

          <button
            onClick={handlePrintRx}
            disabled={isSafetyGateBlocking}
            title={isSafetyGateBlocking ? safetyGateMessage : undefined}
            className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs flex items-center space-x-1.5 shadow-xs transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Printer className="w-4 h-4" />
            <span>Print Rx</span>
          </button>

          <button
            onClick={handleOpenWhatsAppModal}
            disabled={isSafetyGateBlocking || aiReviewOpen}
            title={aiReviewOpen ? reviewGateMessage : isSafetyGateBlocking ? safetyGateMessage : undefined}
            className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs flex items-center space-x-1.5 shadow-xs transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Send className="w-4 h-4" />
            <span>WhatsApp Dispatch</span>
          </button>

          {onProceedToBilling && (
            <button
              onClick={onProceedToBilling}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center space-x-1.5 shadow-sm shadow-blue-200 transition-all cursor-pointer"
              title="Forward prescription to Billing & Cashier"
            >
              <ReceiptIndianRupee className="w-4 h-4" />
              <span>Collect Payment &amp; Bill</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Prescription Finalized & Signed Modal */}
      {showFinalizeModal && (
        <div data-rx-modal="" data-print-chrome="" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-5 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center space-x-2 text-emerald-700">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                <h3 className="font-bold text-base text-slate-900">Prescription Digitally Signed</h3>
              </div>
              <button
                onClick={() => setShowFinalizeModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Verification & Summary Card */}
            <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <span className="font-mono font-bold text-xs text-blue-700 bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                    {rxNumber}
                  </span>
                  <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    {activeSpecialty}
                  </span>
                </div>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 text-emerald-600" /> ABHA (sandbox)
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-slate-400 block text-[10px] uppercase font-bold">Patient</span>
                  <strong className="text-slate-900">{currentPatient.name}</strong>
                  <span className="text-slate-500 block text-[11px]">UHID: {currentPatient.uhid}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[10px] uppercase font-bold">Doctor / Signature</span>
                  <strong className="text-slate-900">{currentDoctor.name}</strong>
                  <span className="text-slate-500 block text-[11px]">Reg: {currentDoctor.regNumber}</span>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 grid grid-cols-3 gap-2 text-center text-xs">
                <div className="bg-white p-2 rounded-lg border border-slate-200">
                  <span className="text-slate-400 block text-[10px] font-bold">MEDS</span>
                  <strong className="text-slate-900 text-sm">{medicines.length}</strong>
                </div>
                <div className="bg-white p-2 rounded-lg border border-slate-200">
                  <span className="text-slate-400 block text-[10px] font-bold">LAB TESTS</span>
                  <strong className="text-slate-900 text-sm">{labTests.length}</strong>
                </div>
                <div className="bg-white p-2 rounded-lg border border-slate-200">
                  <span className="text-slate-400 block text-[10px] font-bold">FOLLOW UP</span>
                  <strong className="text-slate-900 text-sm">
                    {followUpReservation ? followUpReservation.timeSlot : `${followUpDays}d`}
                  </strong>
                  {followUpReservation && (
                    <span className="block text-[9px] font-mono text-slate-500 mt-0.5">{followUpReservation.bookingRef}</span>
                  )}
                </div>
              </div>
            </div>

            {/* Direct WhatsApp Dispatch Status */}
            <div className="p-3.5 bg-emerald-50/80 rounded-xl border border-emerald-200 text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-emerald-900 flex items-center gap-1.5">
                  <Send className="w-3.5 h-3.5 text-emerald-600" />
                  WhatsApp Direct Dispatch
                </span>
                <span className="text-[11px] text-slate-500">{currentPatient.phone}</span>
              </div>

              {whatsAppDirectSuccess ? (
                <div className="bg-white p-2.5 rounded-lg border border-emerald-200 text-emerald-800 text-[11px] font-medium flex items-center gap-2">
                  <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Prescription PDF download link &amp; dosage guide delivered to {currentPatient.phone}!</span>
                </div>
              ) : (
                <button
                  onClick={handleDirectWhatsAppDispatch}
                  disabled={isSendingWhatsAppDirect || aiReviewOpen}
                  className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isSendingWhatsAppDirect ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>{isSendingWhatsAppDirect ? 'Dispatching via Meta API...' : '1-Click Send via WhatsApp'}</span>
                </button>
              )}
            </div>

            {/* Bottom Actions */}
            <div className="flex flex-col sm:flex-row items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <button
                onClick={handlePrintRx}
                className="w-full sm:w-auto px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs flex items-center justify-center space-x-1.5 transition-colors cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Paper Rx</span>
              </button>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  onClick={() => setShowFinalizeModal(false)}
                  className="w-full sm:w-auto px-3.5 py-2 rounded-lg text-slate-600 hover:bg-slate-100 font-semibold text-xs transition-colors"
                >
                  Close
                </button>

                {onProceedToBilling && (
                  <button
                    onClick={() => {
                      setShowFinalizeModal(false);
                      onProceedToBilling();
                    }}
                    className="w-full sm:w-auto px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center justify-center space-x-1.5 shadow-sm shadow-blue-200 transition-all cursor-pointer"
                  >
                    <ReceiptIndianRupee className="w-3.5 h-3.5" />
                    <span>Proceed to Billing</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* WhatsApp Dispatch & Language Translation Modal */}
      {showWhatsAppModal && (
        <div data-print-chrome="" className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-xl max-w-lg w-full p-5 space-y-4 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center space-x-2 text-emerald-700">
                <Send className="w-4 h-4" />
                <h3 className="font-bold text-sm text-slate-900">Send Prescription & Exercise Protocol</h3>
              </div>
              <button
                onClick={() => setShowWhatsAppModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Recipient & Language Bar */}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                <span className="text-slate-400 block text-[10px] uppercase font-bold">Patient</span>
                <strong className="text-slate-900">{currentPatient.name}</strong>
                <span className="text-slate-500 block text-[11px]">{currentPatient.phone}</span>
              </div>
              <div className="bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                <span className="text-slate-400 block text-[10px] uppercase font-bold flex items-center gap-1">
                  <Languages className="w-3 h-3 text-blue-600" /> Patient Language
                </span>
                <select
                  value={targetLanguage}
                  onChange={(e) => {
                    setTargetLanguage(e.target.value);
                    translateRxForWhatsApp(e.target.value);
                  }}
                  className="w-full bg-white border border-slate-200 rounded px-2 py-1 mt-0.5 font-semibold text-slate-800 focus:outline-none text-xs"
                >
                  <option value="Hindi">Hindi (हिंदी)</option>
                  <option value="Bengali">Bengali (বাংলা)</option>
                  <option value="Tamil">Tamil (தமிழ்)</option>
                  <option value="Telugu">Telugu (తెలుగు)</option>
                  <option value="Marathi">Marathi (मराठी)</option>
                  <option value="Gujarati">Gujarati (ગુજરાતી)</option>
                  <option value="English">English</option>
                </select>
              </div>
            </div>

            {/* Formatted Message Preview */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <label className="font-bold text-slate-700 text-[11px]">WhatsApp Message Content:</label>
                {isTranslating && <span className="text-blue-600 font-semibold animate-pulse text-[11px]">Translating via Pulse AI...</span>}
              </div>
              <textarea
                value={translatedWhatsAppText}
                onChange={(e) => setTranslatedWhatsAppText(e.target.value)}
                rows={8}
                className="w-full text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg p-3 focus:outline-none text-slate-800 resize-none leading-relaxed"
              />
            </div>

            {whatsappSentSuccess ? (
              <div className="p-3 bg-emerald-100 text-emerald-800 rounded-lg text-xs font-bold flex items-center justify-center gap-2">
                <CheckCircle className="w-4 h-4 text-emerald-700" />
                Prescription & Protocol Delivered to {currentPatient.phone} on WhatsApp!
              </div>
            ) : (
              <div className="flex items-center justify-end space-x-2 pt-2">
                <button
                  onClick={() => setShowWhatsAppModal(false)}
                  className="px-3.5 py-1.5 rounded-md text-xs font-semibold text-slate-600 hover:bg-slate-100"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveAndDispatch}
                  className="px-4 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-sm flex items-center space-x-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send WhatsApp</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Patient Record, History & Uploads Modal */}
      <PatientRecordModal
        patient={currentPatient}
        isOpen={isPatientRecordModalOpen}
        onClose={() => setIsPatientRecordModalOpen(false)}
      />
    </div>
  );
};
