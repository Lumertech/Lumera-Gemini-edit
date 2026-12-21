import React, { useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Compass,
  FlaskConical,
  Leaf,
  Plus,
  RefreshCw,
  Sparkles,
  Stethoscope,
  Thermometer,
  Users,
} from "lucide-react";
import type {
  Appointment,
  Doctor,
  HomeopathyAssessment,
  LabReportRecord,
  Patient,
  Prescription,
} from "../types";
import type { NavView } from "./Navbar";
import { apiFetch } from "../api/http";
import { clinicCalendarDate } from "../lib/clinicDay";
import { formatHomeInr } from "../lib/clinicNav";
import { phoneKey10 } from "../lib/sharedMobile";

interface HomeopathyPracticeDeckProps {
  patients: Patient[];
  appointments: Appointment[];
  prescriptions?: Prescription[];
  doctor: Doctor;
  todayPendingInr: number;
  withDoctorCount: number;
  followUpsToday: number;
  onOpen: (view: NavView) => void;
  onSelectPatient?: (patient: Patient) => void;
  onStartConsult?: (appointment: Appointment) => void;
  onRegisterFamilyMember?: (phone: string) => void;
}

type HomeoDeckTab = "constitutional" | "secondrx" | "acute" | "dispensary";

interface DispensingLedgerItem {
  id: string;
  date: string;
  patientName: string;
  uhid: string;
  remedyAndPotency: string;
  vehicle: string;
  posology: string;
  source: "rx" | "manual";
}

const DISPENSE_STORAGE_KEY = "lumera_homeopathy_dispense_ledger_v1";

function readDispenseLedger(): DispensingLedgerItem[] {
  try {
    const raw = localStorage.getItem(DISPENSE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const HomeopathyPracticeDeck: React.FC<HomeopathyPracticeDeckProps> = ({
  patients,
  appointments,
  prescriptions: propPrescriptions,
  doctor,
  todayPendingInr,
  withDoctorCount,
  followUpsToday,
  onOpen,
  onSelectPatient,
  onStartConsult,
  onRegisterFamilyMember,
}) => {
  const [activeTab, setActiveTab] = useState<HomeoDeckTab>("constitutional");
  const [fetchedRx, setFetchedRx] = useState<Prescription[]>([]);
  const [labReports, setLabReports] = useState<LabReportRecord[]>([]);
  const [manualDispenses, setManualDispenses] = useState<DispensingLedgerItem[]>(() =>
    readDispenseLedger()
  );
  const [isDispenseModalOpen, setIsDispenseModalOpen] = useState(false);
  const [dispPatientId, setDispPatientId] = useState("");
  const [dispRemedy, setDispRemedy] = useState("Sulphur 200C + Sac Lac");
  const [dispVehicle, setDispVehicle] = useState("Cane Sugar Globules #30 (1 Dram)");
  const [dispPosology, setDispPosology] = useState(
    "4 globules weekly empty stomach; Sac Lac #40 BD × 14 days"
  );

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      apiFetch<{ prescriptions?: Prescription[] }>("/api/prescriptions").catch(() => ({
        prescriptions: [],
      })),
      apiFetch<{ labReports?: LabReportRecord[]; reports?: LabReportRecord[] }>(
        "/api/lab-reports"
      ).catch(() => ({ labReports: [], reports: [] })),
    ]).then(([rxRes, labRes]) => {
      if (cancelled) return;
      if (Array.isArray(rxRes.prescriptions)) setFetchedRx(rxRes.prescriptions);
      const nextLabs = Array.isArray(labRes.labReports)
        ? labRes.labReports
        : Array.isArray(labRes.reports)
          ? labRes.reports
          : [];
      setLabReports(nextLabs);
    });
    return () => {
      cancelled = true;
    };
  }, [doctor.id, patients.length]);

  const prescriptions = useMemo(() => {
    const byId = new Map<string, Prescription>();
    for (const r of propPrescriptions || []) if (r?.id) byId.set(r.id, r);
    for (const r of fetchedRx) if (r?.id) byId.set(r.id, r);
    return [...byId.values()].sort((a, b) =>
      String(b.date || "").localeCompare(String(a.date || ""))
    );
  }, [propPrescriptions, fetchedRx]);

  const latestHomeoByPatient = useMemo(() => {
    const map = new Map<string, { rx: Prescription; hom: HomeopathyAssessment }>();
    for (const rx of prescriptions) {
      if (!rx.patientId || !rx.homeopathyAssessment) continue;
      if (!map.has(rx.patientId)) {
        map.set(rx.patientId, { rx, hom: rx.homeopathyAssessment });
      }
    }
    return map;
  }, [prescriptions]);

  const sharedHouseholdsCount = useMemo(() => {
    const byPhone = new Map<string, number>();
    for (const p of patients) {
      const k = phoneKey10(p.phone);
      if (!k) continue;
      byPhone.set(k, (byPhone.get(k) || 0) + 1);
    }
    let multi = 0;
    for (const count of byPhone.values()) if (count > 1) multi++;
    return multi;
  }, [patients]);

  const today = clinicCalendarDate();
  const todaysQueue = useMemo(
    () =>
      appointments
        .filter((a) => a.date === today && a.status !== "Cancelled")
        .sort((a, b) => (a.tokenNumber || 99) - (b.tokenNumber || 99)),
    [appointments, today]
  );

  const secondRxCases = useMemo(
    () =>
      prescriptions.filter(
        (rx) =>
          rx.homeopathyAssessment?.clinicalMode === "Follow-Up & Second Prescription" ||
          (rx.homeopathyAssessment?.kentObservation &&
            rx.homeopathyAssessment.kentObservation !== "Not Applicable (First Visit)")
      ),
    [prescriptions]
  );

  const acuteCases = useMemo(
    () =>
      prescriptions.filter(
        (rx) =>
          rx.homeopathyAssessment?.clinicalMode === "Acute & Seasonal Prescribing" ||
          Boolean(rx.homeopathyAssessment?.ailmentsFromCausation)
      ),
    [prescriptions]
  );

  const dispensingRows = useMemo<DispensingLedgerItem[]>(() => {
    const fromRx: DispensingLedgerItem[] = prescriptions
      .filter((rx) => Boolean(rx.homeopathyAssessment) || (rx.medicines || []).length > 0)
      .map((rx) => {
        const hom = rx.homeopathyAssessment;
        const leadMed = rx.medicines?.[0];
        return {
          id: `rx-disp-${rx.id}`,
          date: rx.date || today,
          patientName: rx.patientName,
          uhid: rx.patientUhid,
          remedyAndPotency:
            hom?.selectedSimillimum && hom?.potencyAndScale
              ? `${hom.selectedSimillimum} • ${hom.potencyAndScale}`
              : leadMed?.drugName || "Constitutional Remedy",
          vehicle: hom?.dispensingVehicle || "Cane Sugar Globules #30 (1 Dram)",
          posology:
            hom?.repetitionSchedule ||
            leadMed?.instructions ||
            `${leadMed?.dosage || "4 Globules"} (${leadMed?.frequency || "1-0-1"})`,
          source: "rx",
        };
      });
    return [...manualDispenses, ...fromRx];
  }, [prescriptions, manualDispenses, today]);

  const handleSaveManualDispense = (e: React.FormEvent) => {
    e.preventDefault();
    const target = patients.find((p) => p.id === dispPatientId) || patients[0];
    if (!target) return;
    const entry: DispensingLedgerItem = {
      id: `manual-hom-${Date.now()}`,
      date: today,
      patientName: target.name,
      uhid: target.uhid,
      remedyAndPotency: dispRemedy.trim() || "Sulphur 200C",
      vehicle: dispVehicle,
      posology: dispPosology.trim() || "4 globules empty stomach",
      source: "manual",
    };
    const next = [entry, ...manualDispenses];
    setManualDispenses(next);
    try {
      localStorage.setItem(DISPENSE_STORAGE_KEY, JSON.stringify(next));
    } catch {}
    setIsDispenseModalOpen(false);
  };

  return (
    <div className="space-y-4" data-testid="homeopathy-practice-deck">
      {/* Banner & KPI Strip */}
      <div className="rounded-2xl bg-gradient-to-r from-lime-900 via-emerald-900 to-teal-900 text-white p-5 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-lime-400/20 text-lime-200 border border-lime-300/30">
              <Leaf className="w-3.5 h-3.5" />
              <span>AYUSH • NCH / CCRH Classical Homoeopathy Desk</span>
            </div>
            <h2 className="text-lg sm:text-xl font-bold">
              {doctor.name} — Constitutional Case-Taking, Repertorization &amp; HPI Dispensary
            </h2>
            <p className="text-xs text-lime-100/90">
              Organon §83–104 Totality • Thermal &amp; Miasmatic Profiling • Kent&apos;s 12 Observations • 50-Millesimal (LM), Centesimal, Biochemic &amp; Mother Tincture Ledger
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onOpen("rx")}
              className="px-3.5 py-2 rounded-xl bg-lime-400 text-slate-950 font-bold text-xs hover:bg-lime-300 transition-colors flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              New Constitutional Case / Rx
            </button>
            <button
              type="button"
              onClick={() => setIsDispenseModalOpen(true)}
              className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white font-semibold text-xs border border-white/20 flex items-center gap-1.5"
            >
              <FlaskConical className="w-3.5 h-3.5" />
              Log HPI Dispensing Vial
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 mt-4">
          <div className="rounded-xl bg-white/10 border border-white/15 p-3">
            <div className="text-[11px] text-lime-200">Constitutional Registry</div>
            <div className="text-lg font-bold">{patients.length} Patients</div>
          </div>
          <div className="rounded-xl bg-white/10 border border-white/15 p-3">
            <div className="text-[11px] text-lime-200">Today&apos;s Case Queue</div>
            <div className="text-lg font-bold">
              {todaysQueue.length} ({withDoctorCount} active)
            </div>
          </div>
          <div className="rounded-xl bg-white/10 border border-white/15 p-3">
            <div className="text-[11px] text-lime-200">Second-Rx / Sac Lac</div>
            <div className="text-lg font-bold">
              {secondRxCases.length || followUpsToday} Follow-ups
            </div>
          </div>
          <div className="rounded-xl bg-white/10 border border-white/15 p-3">
            <div className="text-[11px] text-lime-200">Correlated Labs (IgE/TSH)</div>
            <div className="text-lg font-bold">{labReports.length} Reports</div>
          </div>
          <div className="rounded-xl bg-white/10 border border-white/15 p-3">
            <div className="text-[11px] text-lime-200">Pending Dispensing Dues</div>
            <div className="text-lg font-bold">{formatHomeInr(todayPendingInr)}</div>
          </div>
        </div>
      </div>

      {/* Today's Live OPD Strip */}
      {todaysQueue.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-2xs">
          <div className="flex items-center justify-between mb-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
              <Stethoscope className="w-3.5 h-3.5 text-lime-700" />
              Today&apos;s Homoeopathy OPD &amp; Follow-up Tokens
            </h3>
            <button
              type="button"
              onClick={() => onOpen("queue")}
              className="text-xs font-semibold text-lime-800 hover:underline"
            >
              Open Full Queue →
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {todaysQueue.slice(0, 6).map((apt) => {
              const pat = patients.find((p) => p.id === apt.patientId);
              const latest = latestHomeoByPatient.get(apt.patientId);
              return (
                <div
                  key={apt.id}
                  className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-lime-800 text-white">
                        #{apt.tokenNumber}
                      </span>
                      <span className="text-xs font-bold text-slate-900 truncate">
                        {apt.patientName}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 truncate mt-0.5">
                      {apt.timeSlot} • {apt.type}
                    </div>
                    {latest?.hom?.selectedSimillimum && (
                      <div className="text-[10px] font-semibold text-lime-800 truncate mt-0.5">
                        Simillimum: {latest.hom.selectedSimillimum} ({latest.hom.thermalReaction || "Constitutional"})
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (onStartConsult) onStartConsult(apt);
                      else if (pat && onSelectPatient) {
                        onSelectPatient(pat);
                        onOpen("rx");
                      } else {
                        onOpen("rx");
                      }
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-lime-700 text-white text-[11px] font-semibold hover:bg-lime-800 shrink-0"
                  >
                    Consult
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 4 Clinical Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          {
            id: "constitutional" as const,
            label: `Constitutional & Miasmatic Cases (${patients.length})`,
            icon: BookOpen,
          },
          {
            id: "secondrx" as const,
            label: `Second-Rx & Hering's Law (${secondRxCases.length})`,
            icon: RefreshCw,
          },
          {
            id: "acute" as const,
            label: `Acute & Seasonal L-S-M-C (${acuteCases.length})`,
            icon: Thermometer,
          },
          {
            id: "dispensary" as const,
            label: `HPI Dispensary & Globule Ledger (${dispensingRows.length})`,
            icon: FlaskConical,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-colors ${
                active
                  ? "bg-lime-800 text-white border-lime-900"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-lime-50"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: CONSTITUTIONAL REGISTRY */}
      {activeTab === "constitutional" && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Constitutional Totality, Thermal State &amp; Miasmatic Registry
              </h3>
              <p className="text-xs text-slate-500">
                Individualized chronic charts with family household linking ({sharedHouseholdsCount} shared-mobile family group{sharedHouseholdsCount === 1 ? "" : "s"})
              </p>
            </div>
            {onRegisterFamilyMember && patients[0]?.phone && (
              <button
                type="button"
                onClick={() => onRegisterFamilyMember(patients[0].phone)}
                className="px-3 py-1.5 rounded-lg border border-lime-300 bg-lime-50 text-lime-900 text-xs font-semibold hover:bg-lime-100 flex items-center gap-1.5"
              >
                <Users className="w-3.5 h-3.5" />
                Register Family Member on Shared Mobile
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {patients.map((p) => {
              const latest = latestHomeoByPatient.get(p.id);
              const hom = latest?.hom;
              return (
                <div
                  key={p.id}
                  className="p-3.5 rounded-xl border border-slate-200 hover:border-lime-400 transition-colors bg-slate-50/40 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-slate-900">{p.name}</span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-200 text-slate-700">
                          {p.uhid}
                        </span>
                        {p.relationshipToHolder && p.relationshipToHolder !== "Self" && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">
                            {p.relationshipToHolder}
                            {p.primaryContactName ? ` of ${p.primaryContactName}` : ""}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-600">
                        {p.age}y • {p.gender} • {p.phone}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPatient?.(p);
                        onOpen("rx");
                      }}
                      className="px-2.5 py-1 rounded-lg bg-lime-700 text-white text-xs font-semibold hover:bg-lime-800"
                    >
                      Open Case
                    </button>
                  </div>

                  {p.chronicConditions?.length > 0 && (
                    <div className="text-[11px] text-slate-700">
                      <strong>Chronic Focus:</strong> {p.chronicConditions.join(" • ")}
                    </div>
                  )}

                  {hom && (
                    <div className="flex flex-wrap gap-1.5 pt-1 text-[11px]">
                      {hom.thermalReaction && (
                        <span className="px-2 py-0.5 rounded-md bg-sky-100 text-sky-900 font-semibold">
                          Thermal: {hom.thermalReaction}
                        </span>
                      )}
                      {hom.predominantMiasm && (
                        <span className="px-2 py-0.5 rounded-md bg-purple-100 text-purple-900 font-semibold">
                          Miasm: {hom.predominantMiasm}
                        </span>
                      )}
                      {hom.selectedSimillimum && (
                        <span className="px-2 py-0.5 rounded-md bg-lime-100 text-lime-900 font-bold">
                          Rx: {hom.selectedSimillimum} {hom.potencyAndScale ? `(${hom.potencyAndScale})` : ""}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: SECOND PRESCRIPTION & HERING'S LAW */}
      {activeTab === "secondrx" && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
            <Compass className="w-4 h-4 text-lime-700" />
            Kent&apos;s 12 Observations, Hering&apos;s Law &amp; Sac Lac Follow-up Board
          </h3>
          {secondRxCases.length === 0 ? (
            <p className="text-xs text-slate-500">
              No second-prescription follow-ups logged yet. Open a patient chart and switch to Mode 3 (Follow-Up &amp; Second Rx).
            </p>
          ) : (
            <div className="space-y-2.5">
              {secondRxCases.map((rx) => {
                const hom = rx.homeopathyAssessment!;
                return (
                  <div
                    key={rx.id}
                    className="p-3 rounded-xl border border-lime-200 bg-lime-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="space-y-0.5">
                      <div className="text-xs font-bold text-slate-900">
                        {rx.patientName} ({rx.patientUhid}) • {rx.diagnosis}
                      </div>
                      <div className="text-[11px] text-lime-900 font-semibold">
                        {hom.kentObservation} • {hom.heringsLawDirection}
                      </div>
                      <div className="text-[11px] text-slate-600">
                        Decision: <strong>{hom.secondPrescriptionAction}</strong>
                        {hom.remedyRelationshipNote ? ` — ${hom.remedyRelationshipNote}` : ""}
                      </div>
                    </div>
                    <span className="text-[11px] font-mono px-2 py-1 rounded bg-white border border-lime-300 text-lime-900 shrink-0">
                      {rx.date}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: ACUTE & SEASONAL L-S-M-C */}
      {activeTab === "acute" && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">
            Acute &amp; Seasonal Boenninghausen L-S-M-C Prescriptions
          </h3>
          {acuteCases.length === 0 ? (
            <p className="text-xs text-slate-500">
              No acute L-S-M-C visits recorded yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {acuteCases.map((rx) => {
                const hom = rx.homeopathyAssessment!;
                return (
                  <div key={rx.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-900">
                        {rx.patientName} — {rx.diagnosis}
                      </span>
                      <span className="text-[11px] font-semibold text-lime-800">
                        {hom.selectedSimillimum} {hom.potencyAndScale || ""}
                      </span>
                    </div>
                    {hom.ailmentsFromCausation && (
                      <div className="text-[11px] text-slate-700">
                        <strong>Ailments From:</strong> {hom.ailmentsFromCausation}
                      </div>
                    )}
                    <div className="text-[11px] text-slate-600">
                      {hom.modalitiesAggravation ? `Worse (<): ${hom.modalitiesAggravation} ` : ""}
                      {hom.modalitiesAmelioration ? `| Better (>): ${hom.modalitiesAmelioration}` : ""}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: HPI DISPENSARY LEDGER */}
      {activeTab === "dispensary" && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                In-Clinic HPI Dispensing Register (Globules #30/#40, LM Cups, Mother Tinctures Q &amp; 6X)
              </h3>
              <p className="text-xs text-slate-500">
                Homoeopathic Pharmacopoeia of India (HPI) potency, vehicle, and posology log
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsDispenseModalOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-lime-700 text-white text-xs font-semibold hover:bg-lime-800 flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Dispense Entry
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Patient</th>
                  <th className="py-2 pr-3">Remedy &amp; Potency</th>
                  <th className="py-2 pr-3">HPI Vehicle</th>
                  <th className="py-2">Posology</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {dispensingRows.map((row) => (
                  <tr key={row.id}>
                    <td className="py-2 pr-3 font-mono text-[11px] text-slate-600">{row.date}</td>
                    <td className="py-2 pr-3 font-semibold text-slate-900">
                      {row.patientName}{" "}
                      <span className="text-[10px] text-slate-500 font-mono">({row.uhid})</span>
                    </td>
                    <td className="py-2 pr-3 font-bold text-lime-900">{row.remedyAndPotency}</td>
                    <td className="py-2 pr-3 text-slate-700">{row.vehicle}</td>
                    <td className="py-2 text-slate-600">{row.posology}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Quick Manual HPI Dispense Modal */}
      {isDispenseModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveManualDispense}
            className="bg-white rounded-2xl max-w-md w-full p-5 shadow-xl space-y-3 border border-slate-200"
          >
            <h3 className="text-sm font-bold text-slate-900">
              Log HPI Homoeopathic Remedy Dispensing
            </h3>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Patient</label>
              <select
                value={dispPatientId || patients[0]?.id || ""}
                onChange={(e) => setDispPatientId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              >
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.uhid})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Remedy &amp; Potency
              </label>
              <input
                type="text"
                value={dispRemedy}
                onChange={(e) => setDispRemedy(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Vehicle</label>
              <input
                type="text"
                value={dispVehicle}
                onChange={(e) => setDispVehicle(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Posology</label>
              <input
                type="text"
                value={dispPosology}
                onChange={(e) => setDispPosology(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsDispenseModalOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-lg bg-lime-700 text-white text-xs font-bold hover:bg-lime-800"
              >
                Save to Register
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
