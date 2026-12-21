import type { AppUser, PolyclinicSpecialty } from "../types";
import { demoAccountByEmail } from "./demoAccounts";
import { mapSpecialtyToPackId, persistSpecialtyPackId } from "./specialtyPack";

/** Views a specialty pack may land on or deep-link to. Keep in sync with Navbar NavView. */
export type WorkflowView =
  | "welcome"
  | "reception"
  | "ambient"
  | "rx"
  | "smart-rx"
  | "queue"
  | "appointments"
  | "billing"
  | "portal"
  | "wellness"
  | "therapy-session"
  | "consult-practice"
  | "physio-session"
  | "dental-chart"
  | "gp-home";

export type NoteKind =
  | "medical-rx"
  | "physio-plan"
  | "dental-chart"
  | "service-ticket"
  | "session-note"
  | "consult-brief";

export type BillingLens =
  | "consult-and-pharmacy"
  | "session-and-package"
  | "procedure-fee"
  | "service-and-package"
  | "session-fee"
  | "engagement-fee";

export type FormularyLens = "who-eml" | "rehab-exercises" | "dental-materials" | "salon-menu" | "none";

export type QueueSemantics =
  | "opd-token"
  | "rehab-session"
  | "dental-chair"
  | "treatment-board"
  | "session-list"
  | "meeting-board";

export type WorkflowKind =
  | "medical"
  | "dental"
  | "physio"
  | "therapy"
  | "wellness"
  | "consultant"
  | "front-desk"
  | "patient"
  | "admin";

export interface IntakeField {
  key: string;
  label: string;
  placeholder?: string;
  type?: "text" | "select" | "number";
  options?: string[];
}

export interface WorkflowCta {
  id: string;
  label: string;
  description: string;
  view: WorkflowView;
}

export interface SpecialtyWorkflowPack {
  id: string;
  kind: WorkflowKind;
  specialty: string;
  practiceLine: string;
  homeView: WorkflowView;
  chartLabel: string;
  queueLabel: string;
  receptionLabel: string;
  appointmentsLabel: string;
  primaryCta: string;
  consultTypeDefault: string;
  consultTypes: string[];
  intakeFields: IntakeField[];
  ctas: WorkflowCta[];
  showMedicalRx: boolean;
  rxModule: PolyclinicSpecialty | null;
  sandboxNotice: string;
  noteKind: NoteKind;
  billingLens: BillingLens;
  formularyLens: FormularyLens;
  queueSemantics: QueueSemantics;
  billingLabel: string;
  /** Sidebar label only. The route, API, and records stay `patients`. */
  patientsLabel?: string;
}

const SANDBOX =
  "SANDBOX / DEMO workspace — sample data only. Not ABDM certified.";

function medicalPack(specialty: PolyclinicSpecialty, extra: IntakeField[] = []): SpecialtyWorkflowPack {
  return {
    id: "gp",
    kind: "medical",
    specialty,
    practiceLine: "Doctors & Clinics",
    homeView: "gp-home",
    chartLabel: `${specialty} consult & Rx`,
    queueLabel: `${specialty} OPD queue`,
    receptionLabel: `${specialty} intake`,
    appointmentsLabel: `${specialty} appointments`,
    primaryCta: `Start ${specialty} consult`,
    consultTypeDefault: "Walk-in Consultation",
    consultTypes: ["Walk-in Consultation", "Follow-up", "Report Review", "Emergency Triage"],
    intakeFields: [
      { key: "chiefComplaint", label: "Chief complaint", placeholder: "Why is the patient here today?" },
      ...extra,
    ],
    ctas: [
      { id: "consult", label: `Open ${specialty} chart`, description: "Specialty-locked consult with the matching clinical module.", view: "rx" },
      { id: "intake", label: "Register / check in", description: "Specialty intake at reception, then issue a waiting token.", view: "reception" },
      { id: "queue", label: "OPD queue", description: "Call the next token for this specialty.", view: "queue" },
    ],
    showMedicalRx: true,
    rxModule: specialty,
    sandboxNotice: SANDBOX,
    noteKind: "medical-rx",
    billingLens: "consult-and-pharmacy",
    formularyLens: "who-eml",
    queueSemantics: "opd-token",
    billingLabel: "Consult + pharmacy",
    patientsLabel: "Patients",
  };
}

const PACKS: Record<string, SpecialtyWorkflowPack> = {
  "general medicine": medicalPack("General Medicine", [
    { key: "duration", label: "Symptom duration", placeholder: "e.g. 3 days, 2 weeks" },
  ]),
  cardiology: medicalPack("Cardiology", [
    { key: "chestPain", label: "Chest pain / dyspnoea", placeholder: "Onset, character, at rest or exertion" },
    { key: "nyhaHint", label: "Functional class hint", type: "select", options: ["Unknown", "I", "II", "III", "IV"] },
    { key: "priorCardiac", label: "Prior PTCA / CABG / DAPT", placeholder: "e.g. LAD stent 2024 on Ecosprin + Clopidogrel" },
  ]),
  dermatology: medicalPack("Dermatology", [
    { key: "lesion", label: "Lesion / rash", placeholder: "Site, duration, itch, previous treatment" },
    { key: "priorTopicals", label: "Prior OTC / steroid creams", placeholder: "e.g. None, OTC combination tube" },
  ]),
  orthopedics: medicalPack("Orthopedics", [
    { key: "joint", label: "Affected joint / limb", placeholder: "e.g. Right knee, lumbar spine" },
    {
      key: "weightBearing",
      label: "Weight bearing",
      type: "select",
      options: ["Full", "Partial", "Non-weight bearing", "Unknown"],
    },
    {
      key: "traumaMechanism",
      label: "Mechanism / ADL",
      type: "select",
      options: ["Degenerative / Gradual", "Fall / Slip", "RTA", "Sports", "Squatting painful"],
    },
  ]),
  pediatrics: medicalPack("Pediatrics", [
    { key: "weightKg", label: "Weight (kg)", type: "number", placeholder: "Used for dose checks" },
    { key: "immunisation", label: "Immunisation due", placeholder: "e.g. MMR, none today" },
    {
      key: "feedingHistory",
      label: "Feeding / birth note",
      type: "select",
      options: ["Exclusive BF (0-6m)", "Complementary IYCF", "Formula / Mixed", "Family diet"],
    },
  ]),
  veterinary: medicalPack("Veterinary", [
    { key: "species", label: "Species", type: "select", options: ["Dog", "Cat", "Other"] },
    { key: "breed", label: "Breed", placeholder: "e.g. Indie, Labrador, Persian" },
    { key: "ownerName", label: "Owner (guardian contact)", placeholder: "Person who brings the animal" },
  ]),
  homeopathy: medicalPack("Homeopathy", [
    {
      key: "homeoCaseType",
      label: "Case type",
      type: "select",
      options: ["Constitutional Chronic", "Acute / Seasonal", "Follow-up (Second Rx)", "Mother Tincture / Biochemic"],
    },
    {
      key: "thermalReaction",
      label: "Thermal reaction",
      type: "select",
      options: ["Chilly", "Hot", "Ambithermal", "Unknown"],
    },
    { key: "modalitiesHint", label: "Key modalities (< / >)", placeholder: "e.g. < damp cold, morning; > warmth, pressure" },
  ]),
  gynecology: medicalPack("Gynecology", [
    {
      key: "gynaeVisitCategory",
      label: "Visit category",
      type: "select",
      options: ["Antenatal (ANC)", "Menstrual / AUB", "PCOS / Fertility", "Postnatal / Preventive Pap"],
    },
    { key: "lmp", label: "LMP date", placeholder: "YYYY-MM-DD if known" },
    { key: "obstetric", label: "G / P / L / A", placeholder: "e.g. G2P1L1A0" },
    { key: "menstrualCycle", label: "Cycle / screening note", placeholder: "e.g. 4/28d regular, Hb 10.8, Pap NILM" },
  ]),
  ent: medicalPack("ENT", [
    { key: "entSite", label: "Primary site", type: "select", options: ["Ear", "Nose", "Throat", "Neck", "Vertigo", "Mixed"] },
    { key: "hearing", label: "Hearing / obstruction notes", placeholder: "Laterality, duration, discharge, OSMF check" },
  ]),
  neurology: medicalPack("Neurology", [
    { key: "neuroOnset", label: "Onset & semiology", placeholder: "Acute / episodic, aura, seizure/neuropathy note" },
  ]),
  ophthalmology: medicalPack("Ophthalmology", [
    { key: "eye", label: "Affected eye", type: "select", options: ["OD", "OS", "OU", "Unknown"] },
    { key: "vision", label: "Vision & systemic DR/HTN note", placeholder: "Blur, glare, diabetes duration, spectacles" },
  ]),
  "dental surgery": {
    id: "dental",
    kind: "dental",
    specialty: "Dental Surgery",
    practiceLine: "Dentists",
    homeView: "dental-chart",
    chartLabel: "Dental chart & visit",
    queueLabel: "Dental chair queue",
    receptionLabel: "Dental intake",
    appointmentsLabel: "Dental appointments",
    primaryCta: "Open dental chart",
    consultTypeDefault: "Dental examination",
    consultTypes: ["Dental examination", "Scaling", "Restoration", "RCT review", "Extraction"],
    intakeFields: [
      { key: "toothPain", label: "Tooth / pain site", placeholder: "e.g. Upper right 16, sensitivity to cold" },
      { key: "lastVisit", label: "Last dental visit", placeholder: "Approximate month/year" },
      {
        key: "hygiene",
        label: "Oral hygiene",
        type: "select",
        options: ["Good", "Fair", "Poor / heavy calculus", "Unknown"],
      },
    ],
    ctas: [
      { id: "chart", label: "Odontogram / dental visit", description: "Tooth chart and planned procedures — not a GP Rx pad.", view: "rx" },
      { id: "intake", label: "Dental intake", description: "Chief dental complaint and chair assignment.", view: "reception" },
      { id: "queue", label: "Chair queue", description: "Waiting and in-chair tokens.", view: "queue" },
    ],
    showMedicalRx: true,
    rxModule: "Dental Surgery",
    sandboxNotice: SANDBOX,
    noteKind: "dental-chart",
    billingLens: "procedure-fee",
    formularyLens: "dental-materials",
    queueSemantics: "dental-chair",
    billingLabel: "Chair procedures",
    patientsLabel: "Patients",
  },
  "physiotherapy & rehabilitation": {
    id: "physio",
    kind: "physio",
    specialty: "Physiotherapy & Rehabilitation",
    practiceLine: "Physiotherapists",
    homeView: "physio-session",
    chartLabel: "Physio assessment & session",
    queueLabel: "Rehab session board",
    receptionLabel: "Physio intake",
    appointmentsLabel: "Therapy sessions",
    primaryCta: "Start therapy session",
    consultTypeDefault: "Rehab session",
    consultTypes: ["Initial assessment", "Rehab session", "Post-op protocol", "Sports physio"],
    intakeFields: [
      { key: "area", label: "Affected area", placeholder: "e.g. Left shoulder, L4-L5" },
      { key: "vas", label: "Pain VAS (0–10)", type: "number", placeholder: "0" },
      { key: "onset", label: "Onset / injury", placeholder: "Sports, post-op, gradual" },
    ],
    ctas: [
      { id: "session", label: "Assessment & treatment plan", description: "VAS, ROM, procedures, home exercise — not a doctor Rx-first chart.", view: "rx" },
      { id: "intake", label: "New rehab intake", description: "Area, pain score, session type.", view: "reception" },
      { id: "queue", label: "Today's sessions", description: "Session board for the rehab suite.", view: "queue" },
    ],
    showMedicalRx: true,
    rxModule: "Physiotherapy & Rehabilitation",
    sandboxNotice: SANDBOX,
    noteKind: "physio-plan",
    billingLens: "session-and-package",
    formularyLens: "rehab-exercises",
    queueSemantics: "rehab-session",
    billingLabel: "Sessions & packages",
    patientsLabel: "Patients",
  },
  "psychiatry & mental health": {
    id: "therapy",
    kind: "therapy",
    specialty: "Psychiatry & Mental Health",
    practiceLine: "Therapists",
    homeView: "therapy-session",
    chartLabel: "Therapy session note",
    queueLabel: "Session list",
    receptionLabel: "Therapy intake",
    appointmentsLabel: "Session calendar",
    primaryCta: "Start session note",
    consultTypeDefault: "Counseling session",
    consultTypes: ["Intake session", "Counseling session", "Follow-up", "Crisis support"],
    intakeFields: [
      { key: "presenting", label: "Presenting concern", placeholder: "Client's words — keep brief" },
      {
        key: "modality",
        label: "Modality",
        type: "select",
        options: ["CBT", "Supportive", "Couple / family", "Trauma-informed", "Other"],
      },
      { key: "risk", label: "Risk flag", type: "select", options: ["None noted", "Monitor", "Escalate / refer"] },
    ],
    ctas: [
      { id: "note", label: "Session note", description: "Counseling note and plan. Medicines are not the default path.", view: "therapy-session" },
      { id: "intake", label: "Client intake", description: "Presenting concern and modality.", view: "reception" },
      { id: "calendar", label: "Sessions", description: "Upcoming counseling appointments.", view: "appointments" },
    ],
    showMedicalRx: false,
    rxModule: null,
    sandboxNotice: SANDBOX,
    noteKind: "session-note",
    billingLens: "session-fee",
    formularyLens: "none",
    queueSemantics: "session-list",
    billingLabel: "Session fees",
    patientsLabel: "Clients",
  },
  "wellness & spas": {
    id: "wellness",
    kind: "wellness",
    specialty: "Wellness & Spas",
    practiceLine: "Wellness & Spas",
    homeView: "wellness",
    chartLabel: "Service ticket",
    queueLabel: "Treatment board",
    receptionLabel: "Guest intake",
    appointmentsLabel: "Spa / salon book",
    primaryCta: "Book a service",
    consultTypeDefault: "Spa service",
    consultTypes: ["Spa service", "Salon service", "Package session", "Membership visit"],
    intakeFields: [
      {
        key: "service",
        label: "Requested service",
        type: "select",
        options: ["Hair spa", "Cut & style", "Facial", "Deep tissue massage", "Manicure / pedicure", "Package"],
      },
      {
        key: "package",
        label: "Package / membership",
        type: "select",
        options: ["None / à la carte", "Glow 4-session", "Relax 6-session", "Salon membership"],
      },
      { key: "allergies", label: "Product / skin notes", placeholder: "Fragrance, henna, nut oils…" },
    ],
    ctas: [
      { id: "book", label: "Services & packages", description: "Salon/spa book — not a medical record.", view: "wellness" },
      { id: "guest", label: "Guest check-in", description: "Name, phone, service, package.", view: "reception" },
      { id: "pay", label: "Collect payment", description: "Invoice the service or package.", view: "billing" },
    ],
    showMedicalRx: false,
    rxModule: null,
    sandboxNotice: "SANDBOX / DEMO wellness desk — services and packages only. Not a medical chart. Not ABDM certified.",
    noteKind: "service-ticket",
    billingLens: "service-and-package",
    formularyLens: "salon-menu",
    queueSemantics: "treatment-board",
    billingLabel: "Services & packages",
    patientsLabel: "Guests",
  },
  consulting: {
    id: "consultant",
    kind: "consultant",
    specialty: "Consulting",
    practiceLine: "Consultants",
    homeView: "consult-practice",
    chartLabel: "Consult brief",
    queueLabel: "Meeting board",
    receptionLabel: "Client intake",
    appointmentsLabel: "Meetings",
    primaryCta: "New meeting",
    consultTypeDefault: "Advisory meeting",
    consultTypes: ["Discovery call", "Advisory meeting", "Document review", "Retainer check-in"],
    intakeFields: [
      { key: "topic", label: "Meeting topic", placeholder: "e.g. Pricing review, ops audit" },
      { key: "duration", label: "Duration (minutes)", type: "number", placeholder: "45" },
      { key: "docs", label: "Documents requested", placeholder: "Deck, contract, spreadsheet…" },
    ],
    ctas: [
      { id: "brief", label: "Consult workspace", description: "Meetings, briefs, invoices — not a clinic EMR.", view: "consult-practice" },
      { id: "calendar", label: "Schedule", description: "Book the next advisory slot.", view: "appointments" },
      { id: "invoice", label: "Invoice client", description: "Fee collection for this engagement.", view: "billing" },
    ],
    showMedicalRx: false,
    rxModule: null,
    sandboxNotice: "SANDBOX / DEMO consultant desk — meetings and invoices. Not a medical chart. Not ABDM certified.",
    noteKind: "consult-brief",
    billingLens: "engagement-fee",
    formularyLens: "none",
    queueSemantics: "meeting-board",
    billingLabel: "Engagement fees",
    patientsLabel: "Clients",
  },
};

const FRONT_DESK: SpecialtyWorkflowPack = {
  id: "front-desk",
  kind: "front-desk",
  specialty: "",
  practiceLine: "Front desk",
  homeView: "reception",
  chartLabel: "Desk",
  queueLabel: "OPD queue",
  receptionLabel: "Reception & ABHA intake (sandbox)",
  appointmentsLabel: "Appointments",
  primaryCta: "Register patient",
  consultTypeDefault: "Walk-in Consultation",
  consultTypes: ["Walk-in Consultation", "Follow-up", "Emergency Triage"],
  intakeFields: [],
  ctas: [
    { id: "intake", label: "Register / check in", description: "Issue a waiting token.", view: "reception" },
    { id: "queue", label: "Queue", description: "Live waiting list.", view: "queue" },
    { id: "bill", label: "Billing", description: "Collect at the desk.", view: "billing" },
  ],
  showMedicalRx: false,
  rxModule: null,
  sandboxNotice: SANDBOX,
  noteKind: "medical-rx",
  billingLens: "consult-and-pharmacy",
  formularyLens: "none",
  queueSemantics: "opd-token",
  billingLabel: "Desk collections",
  patientsLabel: "Patients",
};

const PATIENT_PACK: SpecialtyWorkflowPack = {
  id: "patient",
  kind: "patient",
  specialty: "",
  practiceLine: "Patient",
  homeView: "portal",
  chartLabel: "Records",
  queueLabel: "",
  receptionLabel: "",
  appointmentsLabel: "My appointments",
  primaryCta: "Open portal",
  consultTypeDefault: "",
  consultTypes: [],
  intakeFields: [],
  ctas: [],
  showMedicalRx: false,
  rxModule: null,
  sandboxNotice: SANDBOX,
  noteKind: "medical-rx",
  billingLens: "consult-and-pharmacy",
  formularyLens: "none",
  queueSemantics: "opd-token",
  billingLabel: "",
};

const ADMIN_PACK: SpecialtyWorkflowPack = {
  id: "admin",
  kind: "admin",
  specialty: "",
  practiceLine: "Platform",
  homeView: "welcome",
  chartLabel: "Admin",
  queueLabel: "",
  receptionLabel: "",
  appointmentsLabel: "",
  primaryCta: "Admin console",
  consultTypeDefault: "",
  consultTypes: [],
  intakeFields: [],
  ctas: [],
  showMedicalRx: false,
  rxModule: null,
  sandboxNotice: SANDBOX,
  noteKind: "medical-rx",
  billingLens: "consult-and-pharmacy",
  formularyLens: "none",
  queueSemantics: "opd-token",
  billingLabel: "",
};

const DEFAULT_MEDICAL = PACKS["general medicine"];

export const PRACTICE_SPECIALTIES: string[] = [
  "General Medicine",
  "Cardiology",
  "Pediatrics",
  "Veterinary",
  "Homeopathy",
  "Dermatology",
  "Orthopedics",
  "Physiotherapy & Rehabilitation",
  "Gynecology",
  "ENT",
  "Neurology",
  "Ophthalmology",
  "Dental Surgery",
  "Psychiatry & Mental Health",
  "Wellness & Spas",
  "Consulting",
];

export function normalizeSpecialtyKey(value?: string | null): string {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function resolveRxModule(specialty?: string | null): PolyclinicSpecialty {
  const raw = String(specialty || "");
  const s = raw.toLowerCase();
  if (s.includes("physio") || s.includes("rehab")) return "Physiotherapy & Rehabilitation";
  if (s.includes("wellness") || s.includes("spa") || s.includes("salon")) return "Wellness & Spas";
  if (s.includes("consult") && !s.includes("consultation")) return "Consulting";
  if (s.includes("psych") || s.includes("therap") || s.includes("counsel") || s.includes("mental health")) {
    return "Psychiatry & Mental Health";
  }
  if (s.includes("cardio")) return "Cardiology";
  if (s.includes("derm")) return "Dermatology";
  if (s.includes("ortho")) return "Orthopedics";
  if (s.includes("pediatr") || s.includes("paediatr")) return "Pediatrics";
  if (s.includes("veterinar") || s === "vet" || /\bvet\b/.test(s)) return "Veterinary";
  if (s.includes("homeopath") || s.includes("homoeopath") || /\bbhms\b/.test(s)) return "Homeopathy";
  if (s.includes("eye") || s.includes("ophthal")) return "Ophthalmology";
  if (s.includes("dent") || s.includes("oral")) return "Dental Surgery";
  if (s.includes("gyn") || s.includes("obstet")) return "Gynecology";
  if (s === "ent" || s.includes("otolaryng") || /\bent\b/.test(s)) return "ENT";
  if (s.includes("neuro") && !s.includes("surgeon")) return "Neurology";
  if (s.includes("general") || s.includes("physician") || /\bclinics?\b/.test(s) || s === "gp") return "General Medicine";
  const exact = PRACTICE_SPECIALTIES.find((item) => item.toLowerCase() === s);
  return (exact as PolyclinicSpecialty) || "General Medicine";
}

function packForSpecialty(specialty?: string | null): SpecialtyWorkflowPack {
  const packId = mapSpecialtyToPackId(specialty);
  if (packId === "dentist") return PACKS["dental surgery"] || DEFAULT_MEDICAL;
  if (packId === "physio") return PACKS["physiotherapy & rehabilitation"] || DEFAULT_MEDICAL;
  if (packId === "spa_salon") return PACKS["wellness & spas"] || DEFAULT_MEDICAL;
  if (packId === "therapist") return PACKS["psychiatry & mental health"] || DEFAULT_MEDICAL;
  if (packId === "consultant") return PACKS["consulting"] || DEFAULT_MEDICAL;
  const module = resolveRxModule(specialty);
  const key = module.toLowerCase();
  return PACKS[key] || DEFAULT_MEDICAL;
}

/** Rx module for this login — demo emails use displaySpecialty so cardiology@ is not stuck on pack-id `gp`. */
/**
 * Clinic registration may choose Veterinary. The user row still stores the gp
 * pack id. Admin user create/patch keeps rejecting the word "veterinary"
 * because that field is the pack id, not this module.
 */
export function registrationSpecialty(
  raw: unknown
): { ok: true; packId: string; moduleLabel: PolyclinicSpecialty } | { ok: false; error: string } {
  const text = String(raw ?? "").trim();
  if (resolveRxModule(text) === "Veterinary") {
    return { ok: true, packId: "gp", moduleLabel: "Veterinary" };
  }
  if (resolveRxModule(text) === "Homeopathy") {
    return { ok: true, packId: "gp", moduleLabel: "Homeopathy" };
  }
  const mapped = persistSpecialtyPackId(text || "General Medicine", { required: true });
  if (!mapped.ok) return { ok: false, error: mapped.error || "Unknown specialty" };
  return { ok: true, packId: mapped.id, moduleLabel: resolveRxModule(text || mapped.id) };
}

export function clinicianRxSpecialty(user?: AppUser | null, doctorSpecialty?: string): PolyclinicSpecialty {
  const fromEmail = demoAccountByEmail(user?.email)?.displaySpecialty;
  if (fromEmail) return resolveRxModule(fromEmail);
  const doctorModule = String(doctorSpecialty || "").trim() ? resolveRxModule(doctorSpecialty) : null;
  const userPack = mapSpecialtyToPackId(user?.specialty || "");
  if (doctorModule && doctorModule !== "General Medicine") {
    const doctorPack = mapSpecialtyToPackId(doctorSpecialty) || mapSpecialtyToPackId(doctorModule);
    if (!userPack || userPack === "gp" || (doctorPack && userPack === doctorPack)) return doctorModule;
  }
  const pack = workflowForUser(user);
  if (pack.rxModule) return pack.rxModule;
  return resolveRxModule(doctorSpecialty || user?.specialty);
}

export function workflowForUser(user?: AppUser | null): SpecialtyWorkflowPack {
  if (!user) return DEFAULT_MEDICAL;
  if (user.role === "super_admin") return ADMIN_PACK;
  if (user.role === "patient") return PATIENT_PACK;
  if (user.role === "receptionist") return FRONT_DESK;

  const fromEmail = demoAccountByEmail(user.email);
  const specialty = fromEmail?.displaySpecialty || user.specialty || fromEmail?.specialty || "";
  return packForSpecialty(specialty);
}

/** Nav copy for the patients route. Unset packs stay "Patients". */
export function patientsNavLabel(pack: Pick<SpecialtyWorkflowPack, "patientsLabel">): string {
  const label = String(pack.patientsLabel || "").trim();
  return label || "Patients";
}

export function clinicianHomeView(user?: AppUser | null): WorkflowView {
  if (!user) return "queue";
  if (user.role === "receptionist") return "welcome";
  if (user.role === "super_admin") return "welcome";
  // Owners and admins land on the same pack home as their clinicians.
  if (user.role === "CLINIC_ADMIN" || user.role === "polyclinic_admin") {
    return workflowForUser(user).homeView;
  }
  return workflowForUser(user).homeView;
}

export function allowedViewsForWorkflow<T extends string>(base: T[], pack: SpecialtyWorkflowPack): T[] {
  const extra = new Set<string>(base);
  if (pack.kind === "wellness") extra.add("wellness");
  if (pack.kind === "therapy") extra.add("therapy-session");
  if (pack.kind === "consultant") extra.add("consult-practice");
  if (pack.kind === "physio") extra.add("physio-session");
  if (pack.kind === "dental") extra.add("dental-chart");
  if (pack.kind === "medical") extra.add("gp-home");
  if (!pack.showMedicalRx) {
    extra.delete("rx");
    extra.delete("smart-rx");
  }
  return Array.from(extra) as T[];
}

/** Structural fingerprint — titles/labels must not be the only difference between verticals. */
export function workflowFingerprint(pack: SpecialtyWorkflowPack) {
  return {
    kind: pack.kind,
    homeView: pack.homeView,
    noteKind: pack.noteKind,
    billingLens: pack.billingLens,
    formularyLens: pack.formularyLens,
    queueSemantics: pack.queueSemantics,
    showMedicalRx: pack.showMedicalRx,
    intakeKeys: pack.intakeFields.map((f) => f.key).sort(),
  };
}

export function specialtyMatchesDoctor(userSpecialty: string | undefined, doctorSpecialty: string): boolean {
  if (!userSpecialty) return false;
  const a = normalizeSpecialtyKey(userSpecialty);
  const b = normalizeSpecialtyKey(doctorSpecialty);
  if (!a || !b) return false;
  if (a === b) return true;
  return a.includes(b) || b.includes(a) || resolveRxModule(userSpecialty) === resolveRxModule(doctorSpecialty);
}
