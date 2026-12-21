import React, { useState } from 'react';
import {
  Leaf,
  Sparkles,
  BookOpen,
  Thermometer,
  RefreshCw,
  FlaskConical,
  Plus,
  X,
  CheckCircle2,
  AlertTriangle,
  Compass,
} from 'lucide-react';
import type { HomeopathyAssessment, MedicineItem } from '../../types';

export interface HomeopathyDispensedRemedy {
  drugName: string;
  composition: string;
  dosage: string;
  form: MedicineItem['form'];
  frequency: MedicineItem['frequency'];
  timing: MedicineItem['timing'];
  durationDays: number;
  instructions: string;
}

export interface HomeopathyRxModuleProps {
  assessment: HomeopathyAssessment;
  onChange: (next: HomeopathyAssessment) => void;
  onAddDispensedRemedy?: (remedy: HomeopathyDispensedRemedy) => void;
}

export function defaultHomeopathyAssessment(): HomeopathyAssessment {
  return {
    clinicalMode: 'Constitutional & Chronic Case',
    thermalReaction: 'Chilly',
    predominantMiasm: 'Psora',
    susceptibilityLevel: 'Moderate',
    constitutionTemperament: 'Sensitive, conscientious disposition; lean build',
    mentalGenerals: '',
    physicalGenerals: '',
    desiresAndAversions: '',
    sleepAndDreams: '',
    perspirationAndThirst: '',
    repertorySystem: "Kent's Repertory",
    repertorialRubrics: [],
    totalityAndSimillimum: '',
    ailmentsFromCausation: '',
    locationAndSensation: '',
    modalitiesAggravation: '',
    modalitiesAmelioration: '',
    concomitantSymptoms: '',
    allopathicRedFlagTriage: 'Hemodynamically stable; no acute surgical/emergency red flags',
    kentObservation: 'Not Applicable (First Visit)',
    heringsLawDirection: 'Above Downwards & Within Outwards (Curative)',
    secondPrescriptionAction: 'First Constitutional Prescription',
    remedyRelationshipNote: '',
    selectedSimillimum: 'Arsenicum Album',
    potencyAndScale: '200C (Centesimal)',
    dispensingVehicle: 'Cane Sugar Globules #30 (1 Dram)',
    repetitionSchedule: '4 pills stat empty stomach on clean tongue, followed by Sac Lac BD × 14 days',
    adjuvantMotherTinctureOrBiochemic: '',
    dietaryAntidotePrecautions: [
      'Keep 30-minute clean-tongue gap before & after water/food',
      'Avoid raw onion, raw garlic, strong coffee & camphor/menthol balms',
      'Do not touch medicated globules with bare fingers — tip from cap directly onto tongue',
    ],
  };
}

const CLINICAL_MODES: Array<{
  id: NonNullable<HomeopathyAssessment['clinicalMode']>;
  label: string;
  short: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'Constitutional & Chronic Case',
    label: '1. Constitutional & Chronic Case',
    short: 'Mentals, Physical Generals, Thermal, Miasm & Repertory',
    icon: BookOpen,
  },
  {
    id: 'Acute & Seasonal Prescribing',
    label: '2. Acute & Seasonal (L-S-M-C)',
    short: 'Causation, Sensation, Modalities (< / >) & Concomitants',
    icon: Thermometer,
  },
  {
    id: 'Follow-Up & Second Prescription',
    label: '3. Follow-Up & Second Rx',
    short: "Kent's 12 Observations, Hering's Law & Sac Lac Wait",
    icon: RefreshCw,
  },
  {
    id: 'Mother Tincture, Biochemic & Dispensing',
    label: '4. HPI Dispensing, Q & Biochemic',
    short: 'Potency, Globules #30/#40,LM Plus-Method & Tissue Salts',
    icon: FlaskConical,
  },
];

const QUICK_RUBRICS = [
  '[Mind] Ailments from grief, disappointed love or silent mortification',
  '[Mind] Fastidious, anxious restlessness, wants company',
  '[Mind] Mild, yielding, tearful disposition; > consolation & open air',
  '[Mind] Irritability from sedentary mental work & loss of sleep',
  '[Generals] Chilly patient; lack of vital heat; < damp cold weather',
  '[Generals] Hot patient; uncovers feet at night; > cool open air',
  '[Stomach] Thirstless with dry mouth / sips small quantities of warm water',
  '[Stomach] Desires sweets, warm food & salt; aversion to milk/fats',
  '[Abdomen] Flatulent distension < 4 PM to 8 PM (Lycopodium time modality)',
  '[Skin] Ailments after suppression of eruptions by OTC steroid cream',
];

const DIETARY_PRECAUTION_CHIPS = [
  'Keep 30-minute clean-tongue gap before & after water/food',
  'Avoid raw onion, raw garlic, strong coffee & camphor/menthol balms',
  'Do not touch medicated globules with bare fingers — tip from cap directly onto tongue',
  'Store vials tightly capped away from sunlight, camphor, agarbatti & perfumes',
  'Continue existing antihypertensive / diabetic / thyroid medication without abrupt withdrawal',
];

const HPI_QUICK_DISPENSARY: Array<{
  label: string;
  category: 'Polychrest' | 'Nosode / Intercurrent' | 'Mother Tincture (Q)' | 'Biochemic (6X/12X)' | 'Placebo';
  remedy: HomeopathyDispensedRemedy;
}> = [
  {
    label: 'Sulphur 200C (Single Constitutional + Sac Lac)',
    category: 'Polychrest',
    remedy: {
      drugName: 'Sulphur 200C (HPI Centesimal — Globules #30)',
      composition: 'Sulphur 200CH medicated cane-sugar globules (1 Dram)',
      dosage: '4 Globules (Single Constitutional Dose)',
      form: 'Tablet',
      frequency: 'Once a week',
      timing: 'Empty Stomach',
      durationDays: 14,
      instructions: 'Take 4 globules early morning on clean tongue once weekly; do not touch pills by hand.',
    },
  },
  {
    label: 'Pulsatilla Nigricans 200C (PCOS / Sinus / Mild Hot)',
    category: 'Polychrest',
    remedy: {
      drugName: 'Pulsatilla Nigricans 200C (HPI — Globules #30)',
      composition: 'Pulsatilla Nigricans 200CH medicated globules',
      dosage: '4 Globules',
      form: 'Tablet',
      frequency: 'Once a week',
      timing: 'Empty Stomach',
      durationDays: 21,
      instructions: '4 globules early morning empty stomach weekly × 3 doses; keep 30-min clean-tongue gap.',
    },
  },
  {
    label: 'Arsenicum Album 30C (Allergic Rhinitis / Acute GI)',
    category: 'Polychrest',
    remedy: {
      drugName: 'Arsenicum Album 30C (HPI — Globules #30)',
      composition: 'Arsenicum Album 30CH medicated globules (1 Dram)',
      dosage: '4 Globules',
      form: 'Tablet',
      frequency: '1-0-1',
      timing: 'Empty Stomach',
      durationDays: 7,
      instructions: 'Dissolve 4 globules on clean tongue morning & bedtime; stop once acute paroxysm subsides.',
    },
  },
  {
    label: 'Natrum Muriaticum 1M (Migraine / Grief / Thyroid)',
    category: 'Polychrest',
    remedy: {
      drugName: 'Natrum Muriaticum 1M (1000C Powder Packet)',
      composition: 'Natrum Muriaticum 1M single medicated Sac Lac packet',
      dosage: '1 Powder Packet Stat',
      form: 'Tablet',
      frequency: 'Once a week',
      timing: 'Empty Stomach',
      durationDays: 28,
      instructions: 'Packet #1 early morning on empty stomach; follow with Phytum / Sac Lac daily.',
    },
  },
  {
    label: 'Lycopodium Clavatum 200C (4-8 PM Bloating / Uric Acid)',
    category: 'Polychrest',
    remedy: {
      drugName: 'Lycopodium Clavatum 200C (HPI — Globules #40)',
      composition: 'Lycopodium Clavatum 200CH medicated globules (2 Dram)',
      dosage: '4 Globules',
      form: 'Tablet',
      frequency: 'Once a week',
      timing: 'Empty Stomach',
      durationDays: 14,
      instructions: '4 globules once weekly early morning empty stomach; avoid late-night heavy legumes.',
    },
  },
  {
    label: 'Rhus Toxicodendron 200C (Monsoon Joint Stiffness > Motion)',
    category: 'Polychrest',
    remedy: {
      drugName: 'Rhus Toxicodendron 200C (HPI — Globules #30)',
      composition: 'Rhus Toxicodendron 200CH medicated globules',
      dosage: '4 Globules',
      form: 'Tablet',
      frequency: '1-0-1',
      timing: 'Before Food',
      durationDays: 10,
      instructions: '4 globules twice daily 30 min before meals; keep joints warm and dry.',
    },
  },
  {
    label: 'Nux Vomica 30C (APD / Sedentary Stress / Sleeplessness)',
    category: 'Polychrest',
    remedy: {
      drugName: 'Nux Vomica 30C (HPI — Globules #30)',
      composition: 'Nux Vomica 30CH medicated globules',
      dosage: '4 Globules',
      form: 'Tablet',
      frequency: '0-0-1',
      timing: 'At Bedtime',
      durationDays: 10,
      instructions: 'Take 4 globules strictly at bedtime (night remedy); avoid late coffee & stimulants.',
    },
  },
  {
    label: 'Calcarea Phosphorica 6X (Pediatric Adenoids / Dentition)',
    category: 'Biochemic (6X/12X)',
    remedy: {
      drugName: 'Calcarea Phosphorica 6X (Schuessler Biochemic Trituration)',
      composition: 'Calcarea Phosphorica 6X lactose trituration tablets (HPI 25g)',
      dosage: '2 Tablets (Child) / 4 Tablets (Adult)',
      form: 'Tablet',
      frequency: '1-0-1',
      timing: 'Before Food',
      durationDays: 30,
      instructions: 'Dissolve on tongue or in 1 tsp lukewarm water twice daily 20 min before meals.',
    },
  },
  {
    label: 'Kali Phosphoricum 6X (Nerve Tonic / Sleep & Exam Fatigue)',
    category: 'Biochemic (6X/12X)',
    remedy: {
      drugName: 'Kali Phosphoricum 6X (Schuessler Biochemic)',
      composition: 'Kali Phosphoricum 6X trituration tablets (25g)',
      dosage: '4 Tablets',
      form: 'Tablet',
      frequency: '1-0-1',
      timing: 'Before Food',
      durationDays: 21,
      instructions: 'Chew/dissolve 4 tablets in lukewarm water morning & night.',
    },
  },
  {
    label: 'Berberis Vulgaris Q (Renal Calculus / Uric Acid Drain)',
    category: 'Mother Tincture (Q)',
    remedy: {
      drugName: 'Berberis Vulgaris Q (Mother Tincture — HPI 30 mL)',
      composition: 'Berberis Vulgaris Ø standardized HPI hydro-alcoholic tincture',
      dosage: '15 Drops in 1/2 cup lukewarm water',
      form: 'Drops',
      frequency: '1-0-1',
      timing: 'Before Food',
      durationDays: 15,
      instructions: '15 drops in half cup lukewarm water twice daily 30 min before food; maintain 2.5L hydration.',
    },
  },
  {
    label: 'Sabal Serrulata Q / Ashoka Q (Organopathic Support)',
    category: 'Mother Tincture (Q)',
    remedy: {
      drugName: 'Janosia Ashoka Q (Mother Tincture — HPI 30 mL)',
      composition: 'Saraca Indica (Janosia Ashoka) Ø HPI tincture',
      dosage: '12 Drops in 1/2 cup water',
      form: 'Drops',
      frequency: '1-0-1',
      timing: 'Before Food',
      durationDays: 21,
      instructions: '12 drops in half cup lukewarm water twice daily before meals.',
    },
  },
  {
    label: 'Sac Lac / Phytum (Placebo Companion Globules #40)',
    category: 'Placebo',
    remedy: {
      drugName: 'Saccharum Lactis / Phytum (Unmedicated Globules #40 — 2 Dram)',
      composition: 'Pharmaceutical grade cane-sugar / lactose vehicle (Second-Rx / Wait & Watch)',
      dosage: '4 Globules',
      form: 'Tablet',
      frequency: '1-0-1',
      timing: 'Before Food',
      durationDays: 14,
      instructions: '4 pills twice daily on clean tongue between constitutional doses.',
    },
  },
];

export const HomeopathyRxModule: React.FC<HomeopathyRxModuleProps> = ({
  assessment,
  onChange,
  onAddDispensedRemedy,
}) => {
  const [rubricDraft, setRubricDraft] = useState('');
  const [addedToast, setAddedToast] = useState<string | null>(null);

  const activeMode = assessment.clinicalMode || 'Constitutional & Chronic Case';
  const rubrics = assessment.repertorialRubrics || [];
  const precautions = assessment.dietaryAntidotePrecautions || [];

  const patch = (partial: Partial<HomeopathyAssessment>) => {
    onChange({ ...assessment, ...partial });
  };

  const toggleRubric = (rubric: string) => {
    const clean = rubric.trim();
    if (!clean) return;
    const next = rubrics.includes(clean)
      ? rubrics.filter((r) => r !== clean)
      : [...rubrics, clean];
    patch({ repertorialRubrics: next });
  };

  const togglePrecaution = (item: string) => {
    const next = precautions.includes(item)
      ? precautions.filter((p) => p !== item)
      : [...precautions, item];
    patch({ dietaryAntidotePrecautions: next });
  };

  const handleQuickDispense = (entry: (typeof HPI_QUICK_DISPENSARY)[number]) => {
    onAddDispensedRemedy?.(entry.remedy);
    setAddedToast(entry.label);
    window.setTimeout(() => setAddedToast(null), 2400);
  };

  return (
    <div className="no-print bg-gradient-to-br from-lime-50/90 via-emerald-50/60 to-white rounded-xl border border-lime-300/80 p-4 shadow-xs space-y-4">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-lime-200 pb-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-lime-700 text-white flex items-center justify-center shadow-xs">
            <Leaf className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-slate-900">
                Classical Homoeopathy &amp; HPI Dispensing Desk (NCH / CCRH India)
              </h3>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-lime-700 text-white">
                Organon §83–104
              </span>
            </div>
            <p className="text-xs text-slate-600">
              Individualized Mentals &amp; Physical Generals, Miasmatic Background, Kent Repertorization, Hering&apos;s Law Follow-up &amp; Globule/LM/Q Dispensing
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] font-semibold text-lime-900 bg-lime-100/90 border border-lime-300 px-2.5 py-1 rounded-lg">
          <Compass className="w-3.5 h-3.5 text-lime-700" />
          <span>Thermal: {assessment.thermalReaction || 'Chilly'}</span>
          <span>•</span>
          <span>Miasm: {assessment.predominantMiasm || 'Psora'}</span>
        </div>
      </div>

      {/* 4-Mode Clinical Selector */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        {CLINICAL_MODES.map((m) => {
          const Icon = m.icon;
          const active = activeMode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => patch({ clinicalMode: m.id })}
              className={`text-left p-2.5 rounded-lg border transition-all ${
                active
                  ? 'bg-lime-800 text-white border-lime-900 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-lime-400 hover:bg-lime-50/50'
              }`}
            >
              <div className="flex items-center gap-1.5 font-bold text-xs">
                <Icon className={`w-3.5 h-3.5 ${active ? 'text-lime-200' : 'text-lime-700'}`} />
                <span>{m.label}</span>
              </div>
              <p className={`text-[10px] mt-0.5 leading-snug ${active ? 'text-lime-100' : 'text-slate-500'}`}>
                {m.short}
              </p>
            </button>
          );
        })}
      </div>

      {/* MODE 1: CONSTITUTIONAL & CHRONIC CASE */}
      {activeMode === 'Constitutional & Chronic Case' && (
        <div className="space-y-3 bg-white/90 p-3.5 rounded-lg border border-lime-200">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Thermal Reaction</label>
              <select
                value={assessment.thermalReaction || 'Chilly'}
                onChange={(e) => patch({ thermalReaction: e.target.value as HomeopathyAssessment['thermalReaction'] })}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
              >
                <option value="Chilly">Chilly (Wants wraps / warmth)</option>
                <option value="Hot">Hot (Uncovers / wants cool air)</option>
                <option value="Ambithermal">Ambithermal (Sensitive to both)</option>
                <option value="Chilly yet wants open air">Chilly yet wants open air (Puls / Lyc)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Predominant Miasm</label>
              <select
                value={assessment.predominantMiasm || 'Psora'}
                onChange={(e) => patch({ predominantMiasm: e.target.value as HomeopathyAssessment['predominantMiasm'] })}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
              >
                <option value="Psora">Psora (Functional / Hypersensitive)</option>
                <option value="Sycosis">Sycosis (Overgrowth / Warts / PCOS)</option>
                <option value="Syphilis">Syphilis (Ulcerative / Destructive)</option>
                <option value="Tubercular (Pseudo-Psora)">Tubercular (Pseudo-Psora / Recurrent Catarrh)</option>
                <option value="Psoro-Sycotic">Psoro-Sycotic Mixed</option>
                <option value="Trimiasmatic">Trimiasmatic Chronic</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Susceptibility &amp; Vitality</label>
              <select
                value={assessment.susceptibilityLevel || 'Moderate'}
                onChange={(e) => patch({ susceptibilityLevel: e.target.value as HomeopathyAssessment['susceptibilityLevel'] })}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
              >
                <option value="High (Sensitive)">High (Sensitive — Prefer LM / 30C / Single Dose)</option>
                <option value="Moderate">Moderate (Standard 200C Constitutional)</option>
                <option value="Low / Sluggish Reaction">Low / Sluggish (Needs Intercurrent / Q)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Repertory System</label>
              <select
                value={assessment.repertorySystem || "Kent's Repertory"}
                onChange={(e) => patch({ repertorySystem: e.target.value as HomeopathyAssessment['repertorySystem'] })}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
              >
                <option value="Kent's Repertory">Kent&apos;s Repertory (Generals → Particulars)</option>
                <option value="Synthesis / RadarOpus">Synthesis / RadarOpus</option>
                <option value="Boenninghausen's Therapeutic Pocket Book">Boenninghausen&apos;s TPB (L-S-M-C)</option>
                <option value="Boger's BTPB">Boger&apos;s Synoptic Key / BTPB</option>
                <option value="Murphy's Clinical Repertory">Murphy&apos;s Clinical Repertory</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Mental Generals (Will, Emotions, Fears, Ailments From)
              </label>
              <textarea
                rows={2}
                value={assessment.mentalGenerals || ''}
                onChange={(e) => patch({ mentalGenerals: e.target.value })}
                placeholder="e.g. Fastidious, anticipatory anxiety before meetings, suppressed grief, < consolation, fears health/poverty..."
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Physical Generals (Appetite, Desires/Aversions, Thirst, Sweat, Sleep)
              </label>
              <textarea
                rows={2}
                value={assessment.physicalGenerals || ''}
                onChange={(e) => patch({ physicalGenerals: e.target.value })}
                placeholder="e.g. Desires warm sweets & extra salt, aversion to milk; thirst for small sips of warm water; profuse scalp sweat; unrefreshing sleep..."
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Constitution &amp; Diathesis</label>
              <input
                type="text"
                value={assessment.constitutionTemperament || ''}
                onChange={(e) => patch({ constitutionTemperament: e.target.value })}
                placeholder="e.g. Lean neuro-bilious / Fair leucophlegmatic"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Cravings / Aversions &amp; Thirst</label>
              <input
                type="text"
                value={assessment.desiresAndAversions || ''}
                onChange={(e) => patch({ desiresAndAversions: e.target.value })}
                placeholder="e.g. Craves salt/spicy; averse fat; thirstless"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Sleep Posture &amp; Dreams</label>
              <input
                type="text"
                value={assessment.sleepAndDreams || ''}
                onChange={(e) => patch({ sleepAndDreams: e.target.value })}
                placeholder="e.g. Sleeps on abdomen / left side; anxious dreams"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
              />
            </div>
          </div>

          {/* Repertorial Rubrics Builder */}
          <div className="space-y-2 pt-1">
            <label className="block text-[11px] font-bold text-slate-700">
              Key Repertorial Rubrics (Click to toggle or add custom rubric)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_RUBRICS.map((rubric) => {
                const selected = rubrics.includes(rubric);
                return (
                  <button
                    key={rubric}
                    type="button"
                    onClick={() => toggleRubric(rubric)}
                    className={`text-[11px] px-2 py-1 rounded-md border transition-colors ${
                      selected
                        ? 'bg-lime-700 text-white border-lime-800 font-semibold'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-lime-50'
                    }`}
                  >
                    {selected ? '✓ ' : '+ '}
                    {rubric}
                  </button>
                );
              })}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={rubricDraft}
                onChange={(e) => setRubricDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && rubricDraft.trim()) {
                    e.preventDefault();
                    toggleRubric(rubricDraft);
                    setRubricDraft('');
                  }
                }}
                placeholder="Add custom rubric e.g. [Nose] Coryza, annual, morning on waking..."
                className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
              />
              <button
                type="button"
                onClick={() => {
                  if (!rubricDraft.trim()) return;
                  toggleRubric(rubricDraft);
                  setRubricDraft('');
                }}
                className="px-3 py-1.5 rounded-lg bg-lime-700 text-white text-xs font-semibold hover:bg-lime-800 flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Rubric
              </button>
            </div>
            {rubrics.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {rubrics.map((r) => (
                  <span
                    key={r}
                    className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-lime-100 text-lime-900 border border-lime-300 font-medium"
                  >
                    {r}
                    <button type="button" onClick={() => toggleRubric(r)} className="hover:text-rose-700">
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              Totality Synthesis &amp; Materia Medica Differentiation (Simillimum Justification)
            </label>
            <input
              type="text"
              value={assessment.totalityAndSimillimum || ''}
              onChange={(e) => patch({ totalityAndSimillimum: e.target.value })}
              placeholder="e.g. Natrum Mur covers reserved grief + sun headache 10 AM–3 PM + salt craving over Sepia/Ignatia"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
            />
          </div>
        </div>
      )}

      {/* MODE 2: ACUTE & SEASONAL PRESCRIBING */}
      {activeMode === 'Acute & Seasonal Prescribing' && (
        <div className="space-y-3 bg-white/90 p-3.5 rounded-lg border border-lime-200">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Ailments From / Exciting Cause (Causation)
              </label>
              <input
                type="text"
                value={assessment.ailmentsFromCausation || ''}
                onChange={(e) => patch({ ailmentsFromCausation: e.target.value })}
                placeholder="e.g. Getting drenched in monsoon rain, cold dry draft, chilled drinks, Rich wedding meal"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Location, Tissue Affinity &amp; Characteristic Sensation
              </label>
              <input
                type="text"
                value={assessment.locationAndSensation || ''}
                onChange={(e) => patch({ locationAndSensation: e.target.value })}
                placeholder="e.g. Right-to-left throat stitching pain like a splinter; excoriating watery nasal discharge"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-rose-800 mb-1">
                Aggravation Modalities (&lt; Worse By Time / Temp / Motion)
              </label>
              <input
                type="text"
                value={assessment.modalitiesAggravation || ''}
                onChange={(e) => patch({ modalitiesAggravation: e.target.value })}
                placeholder="e.g. < After midnight 1–2 AM, cold air, first motion, damp weather"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-rose-200 bg-rose-50/30"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-emerald-800 mb-1">
                Amelioration Modalities (&gt; Better By)
              </label>
              <input
                type="text"
                value={assessment.modalitiesAmelioration || ''}
                onChange={(e) => patch({ modalitiesAmelioration: e.target.value })}
                placeholder="e.g. > Warm applications, continued gentle motion, warm sips of water"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-emerald-200 bg-emerald-50/30"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Striking Concomitants (PQRS — Peculiar, Queer, Rare, Strange)
              </label>
              <input
                type="text"
                value={assessment.concomitantSymptoms || ''}
                onChange={(e) => patch({ concomitantSymptoms: e.target.value })}
                placeholder="e.g. Parched lips yet completely thirstless during 102°F fever (Gelsemium / Pulsatilla)"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1 flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                Indian Tropical / Emergency Red-Flag Triage
              </label>
              <input
                type="text"
                value={assessment.allopathicRedFlagTriage || ''}
                onChange={(e) => patch({ allopathicRedFlagTriage: e.target.value })}
                placeholder="e.g. Dengue NS1/Platelet check ordered if fever >48h; SpO2 98%; no dehydration/meningeal signs"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
              />
            </div>
          </div>
        </div>
      )}

      {/* MODE 3: FOLLOW-UP & SECOND PRESCRIPTION */}
      {activeMode === 'Follow-Up & Second Prescription' && (
        <div className="space-y-3 bg-white/90 p-3.5 rounded-lg border border-lime-200">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Kent&apos;s 12 Observations Reaction
              </label>
              <select
                value={assessment.kentObservation || 'Not Applicable (First Visit)'}
                onChange={(e) => patch({ kentObservation: e.target.value as HomeopathyAssessment['kentObservation'] })}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
              >
                <option value="Not Applicable (First Visit)">Not Applicable (First Visit)</option>
                <option value="Obs. 3 — Brief Homoeopathic Aggravation then Amelioration (Good)">
                  Obs. 3 — Brief Aggravation followed by Long Amelioration
                </option>
                <option value="Obs. 4 — Steady Recovery without Aggravation (Ideal)">
                  Obs. 4 — Steady Recovery without Aggravation (Ideal)
                </option>
                <option value="Obs. 7 — Full Time Amelioration of Symptoms without Cure (Palliation)">
                  Obs. 7 — Symptom Amelioration Only (Palliation)
                </option>
                <option value="Obs. 8 — Oversensitive / Proving Every Remedy">
                  Obs. 8 — Oversensitive Patient (Switch to LM / Sac Lac)
                </option>
                <option value="Obs. 11 — Old Symptoms Observed to Reappear (Hering's Law)">
                  Obs. 11 — Old Symptoms Reappearing (Do Not Interfere!)
                </option>
                <option value="No Change — Re-evaluate Totality / Block">
                  No Change — Re-evaluate Totality / Miasmatic Block
                </option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Hering&apos;s Law Direction of Cure
              </label>
              <select
                value={assessment.heringsLawDirection || 'Above Downwards & Within Outwards (Curative)'}
                onChange={(e) => patch({ heringsLawDirection: e.target.value as HomeopathyAssessment['heringsLawDirection'] })}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
              >
                <option value="Above Downwards & Within Outwards (Curative)">
                  Above Downwards &amp; Within Outwards (Curative)
                </option>
                <option value="Mental & Sleep Generals Improved First">
                  Mental Calm, Energy &amp; Sleep Improved First
                </option>
                <option value="Stationary — Wait & Watch">Stationary — Wait &amp; Watch</option>
                <option value="Superficial Palliation Only — Check Miasmatic Block">
                  Superficial Palliation Only — Check Miasmatic Block
                </option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">
                Second Prescription Decision
              </label>
              <select
                value={assessment.secondPrescriptionAction || 'Wait & Watch — Sac Lac (Placebo)'}
                onChange={(e) => patch({ secondPrescriptionAction: e.target.value as HomeopathyAssessment['secondPrescriptionAction'] })}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
              >
                <option value="First Constitutional Prescription">First Constitutional Prescription</option>
                <option value="Wait & Watch — Sac Lac (Placebo)">Wait &amp; Watch — Sac Lac (Do Not Disturb Action)</option>
                <option value="Repeat Same Remedy & Potency">Repeat Same Remedy &amp; Potency</option>
                <option value="Step Up Potency (e.g. 200C -> 1M)">Step Up Potency (e.g. 200C → 1M)</option>
                <option value="50-Millesimal LM Plus-Method Next Cup">50-Millesimal LM Plus-Method (10 Succussions)</option>
                <option value="Intercurrent Nosode / Anti-Miasmatic">Intercurrent Nosode (Medorrhinum / Tuberculinum / Psorinum)</option>
                <option value="Change Remedy / Antidote">Change Remedy / Antidote</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              Remedy Relationships (Boenninghausen / Clarke — Complementary, Follows Well, Inimicals Checked)
            </label>
            <input
              type="text"
              value={assessment.remedyRelationshipNote || ''}
              onChange={(e) => patch({ remedyRelationshipNote: e.target.value })}
              placeholder="e.g. Sulphur → Calcarea Carb → Lycopodium trio respected; never give Calcarea directly before Sulphur; Apis & Rhus tox inimical checked"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
            />
          </div>
        </div>
      )}

      {/* MODE 4: MOTHER TINCTURE, BIOCHEMIC & HPI DISPENSING */}
      {activeMode === 'Mother Tincture, Biochemic & Dispensing' && (
        <div className="space-y-3 bg-white/90 p-3.5 rounded-lg border border-lime-200">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Selected Simillimum</label>
              <input
                type="text"
                value={assessment.selectedSimillimum || ''}
                onChange={(e) => patch({ selectedSimillimum: e.target.value })}
                placeholder="e.g. Pulsatilla Nigricans"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Potency &amp; Scale (HPI)</label>
              <select
                value={assessment.potencyAndScale || '200C (Centesimal)'}
                onChange={(e) => patch({ potencyAndScale: e.target.value as HomeopathyAssessment['potencyAndScale'] })}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
              >
                <option value="30C (Centesimal)">30C (Centesimal)</option>
                <option value="200C (Centesimal)">200C (Centesimal)</option>
                <option value="1M (1000C)">1M (1000C)</option>
                <option value="10M">10M</option>
                <option value="0/1 (LM1 — 50-Millesimal)">0/1 (LM1 — 50-Millesimal)</option>
                <option value="0/2 (LM2 — 50-Millesimal)">0/2 (LM2 — 50-Millesimal)</option>
                <option value="0/3 (LM3 — 50-Millesimal)">0/3 (LM3 — 50-Millesimal)</option>
                <option value="Q (Mother Tincture — HPI)">Q (Mother Tincture — HPI)</option>
                <option value="6X (Biochemic Trituration)">6X (Biochemic Trituration)</option>
                <option value="12X (Biochemic Trituration)">12X (Biochemic Trituration)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Dispensing Vehicle</label>
              <select
                value={assessment.dispensingVehicle || 'Cane Sugar Globules #30 (1 Dram)'}
                onChange={(e) => patch({ dispensingVehicle: e.target.value as HomeopathyAssessment['dispensingVehicle'] })}
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
              >
                <option value="Cane Sugar Globules #30 (1 Dram)">Cane Sugar Globules #30 (1 Dram)</option>
                <option value="Cane Sugar Globules #40 (2 Dram)">Cane Sugar Globules #40 (2 Dram)</option>
                <option value="Sac Lac Powder Packets (Doses + Placebo)">Sac Lac Powder Packets (Numbered Doses)</option>
                <option value="50-Millesimal Succussion Bottle (100 mL)">50-Millesimal Succussion Bottle (100 mL)</option>
                <option value="Mother Tincture Dropper (30 mL Sealed HPI)">Mother Tincture Dropper (30 mL Sealed HPI)</option>
                <option value="Biochemic Trituration Tablets (25 g)">Biochemic Trituration Tablets (25 g)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-700 mb-1">Adjuvant Q / Biochemic</label>
              <input
                type="text"
                value={assessment.adjuvantMotherTinctureOrBiochemic || ''}
                onChange={(e) => patch({ adjuvantMotherTinctureOrBiochemic: e.target.value })}
                placeholder="e.g. Kali Phos 6X 4 tabs HS / Berberis Q 15 gtt BD"
                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              Posology &amp; Plussing / Repetition Schedule
            </label>
            <input
              type="text"
              value={assessment.repetitionSchedule || ''}
              onChange={(e) => patch({ repetitionSchedule: e.target.value })}
              placeholder="e.g. Packet #1 early morning Day 1 empty stomach; Sac Lac #40 4 pills BD Day 2–14"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300"
            />
          </div>

          {/* Dietary & Antidote Precautions */}
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1.5">
              Patient Posology &amp; Antidote Precautions (Printed on Rx)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {DIETARY_PRECAUTION_CHIPS.map((chip) => {
                const active = precautions.includes(chip);
                return (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => togglePrecaution(chip)}
                    className={`text-[11px] px-2.5 py-1 rounded-md border transition-colors ${
                      active
                        ? 'bg-emerald-700 text-white border-emerald-800 font-medium'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-emerald-50'
                    }`}
                  >
                    {active ? '✓ ' : '+ '}
                    {chip}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ONE-CLICK HPI DISPENSARY -> ADDS DIRECTLY TO RX PAD */}
      {onAddDispensedRemedy && (
        <div className="bg-white/95 rounded-lg border border-lime-200 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 text-xs font-bold text-lime-900">
              <Sparkles className="w-3.5 h-3.5 text-lime-700" />
              <span>One-Click HPI Dispensary (Polychrests, Biochemic 6X, Mother Tinctures Q &amp; Sac Lac)</span>
            </div>
            {addedToast && (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full">
                <CheckCircle2 className="w-3 h-3" />
                Added to Rx: {addedToast}
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
            {HPI_QUICK_DISPENSARY.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => handleQuickDispense(item)}
                className="text-left px-2.5 py-1.5 rounded-lg border border-slate-200 hover:border-lime-500 hover:bg-lime-50/70 transition-colors flex items-center justify-between gap-2 group"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-slate-800 truncate group-hover:text-lime-900">
                    {item.label}
                  </div>
                  <div className="text-[10px] text-slate-500">{item.category}</div>
                </div>
                <Plus className="w-3.5 h-3.5 text-lime-700 shrink-0" />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
