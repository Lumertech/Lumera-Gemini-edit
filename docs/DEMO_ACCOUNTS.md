# SANDBOX / DEMO accounts

Shared password for every seeded `@lumera.me` login: **`Lumera@2026`**.

This is a local / staging matrix. It is **not** production. ABDM paths are NHA sandbox — not certified.

## Role model (founder lock 2026-09-11 · Product #70)

Seed emails **already match** this lock — no new personas required.

| Track | Master | Sub | Branches |
|---|---|---|---|
| **Individual** | `doctor@lumera.me` (`doctor`) | `reception@lumera.me` / `receptionist@lumera.me` | Not in this track (no CLINIC_ADMIN) |
| **Polyclinic** | `clinic.admin@lumera.me` (`CLINIC_ADMIN`) | Multiple practitioner subs on the demo roster | CLINIC_ADMIN owns Branches / multi-clinic |
| **Platform** | `admin@lumera.me` (`super_admin`) | — | Super Admin ≠ clinic Admin ≠ Branches. Tenant detail may show a **support-only** branch count. |

Register / create-clinic first paint stays **Individual** (`DEFAULT_PRACTICE_TYPE`). `clinic.admin@lumera.me` is the single explicit Multi-specialty demo and does **not** change that default.

**OTP honesty (www / sandbox smoke):** seeded product-demo emails in this matrix complete email+password login with `requiresOtp: false` — a sandbox/demo password session, same path as `#56` admin desk login. WhatsApp OTP is not invented in chat and is not echoed in production JSON. This does **not** weaken auth for real clinic emails (any domain other than the seeded `@lumera.me` allowlist still requires Graph OTP in production). Client `skipOtp` is never honored in production for non-allowlisted users.

Product table (login picker lists these first): `admin@` · `reception@` · `gp.doctor@` · `physio.doctor@` · `dentist.doctor@` · `spa.doctor@` · `therapist@` · `consultant@`. `dentist@` / `physio@` / `wellness@` / medical `cardiology@`… remain extras.

| Email | Role | Practice type | Practice line | Specialty pack | Lands on |
|---|---|---|---|---|---|
| `admin@lumera.me` | super_admin | platform only (not clinic admin) | Platform | — | Platform console (no Branches) |
| `receptionist@lumera.me` | receptionist | **individual** | Front desk | — | Reception (no Multispecialty chrome) |
| `reception@lumera.me` | receptionist | **individual** | Front desk | — | Reception (legacy alias) |
| `clinic.admin@lumera.me` | CLINIC_ADMIN | **polyclinic** (opt-in demo only) | Doctors & Clinics | General Medicine | Welcome / multi-specialty clinic home |
| `patient@lumera.me` | patient | individual | Patient | — | Patient portal |
| `doctor@lumera.me` | doctor | individual | Doctors & Clinics | General Medicine | OPD queue + GP Rx |
| `cardiology@lumera.me` | doctor | individual | Doctors & Clinics | Cardiology | Cardiology module |
| `dermatology@lumera.me` | doctor | individual | Doctors & Clinics | Dermatology | Dermatology module |
| `orthopedics@lumera.me` | doctor | individual | Doctors & Clinics | Orthopedics | Orthopedics module |
| `pediatrics@lumera.me` | doctor | individual | Doctors & Clinics | Pediatrics | Pediatrics module |
| `veterinary@lumera.me` | doctor | individual | Doctors & Clinics | Veterinary | Companion animal command deck & WSAVA chart |
| `homeopathy@lumera.me` | doctor | individual | Doctors & Clinics | Homeopathy | Classical homoeopathy command deck, repertorization & HPI dispensing |
| `gynecology@lumera.me` | doctor | individual | Doctors & Clinics | Gynecology | Gynecology module |
| `ent@lumera.me` | doctor | individual | Doctors & Clinics | ENT | ENT intake + consult |
| `ophthalmology@lumera.me` | doctor | individual | Doctors & Clinics | Ophthalmology | Ophthalmology module |
| `dentist@lumera.me` | doctor | individual | Dentists | Dental Surgery | Dental chair / odontogram (not GP queue) |
| `physio@lumera.me` | doctor | individual | Physiotherapists | Physiotherapy & Rehabilitation | Physio session board (exercises/packages, not GP Rx) |
| `therapist@lumera.me` | doctor | individual | Therapists | Psychiatry & Mental Health | Therapy session desk |
| `wellness@lumera.me` | doctor | individual | Wellness & Spas | Wellness & Spas | Salon/spa book (not a medical chart) |
| `consultant@lumera.me` | doctor | individual | Consultants | Consulting | Meetings / briefs / invoices |

Every specialty doctor above is an **individual** practice login. They land the matching specialty pack (GP / physio / dental / therapy / wellness / consultant), not the generic Multispecialty welcome roster.

`users.specialty` / `users.pack_id` persist pack ids only: `gp` | `physio` | `dentist` | `spa_salon` | `therapist` | `consultant`. Admin Create/Edit dropdowns write those ids (human labels are display-only).

### Suspended-tenant QA fixture (#54)

| Email | Tenant | Status | Notes |
|---|---|---|---|
| `suspended.clinic@lumera.me` | `tenant-suspended-demo` | **suspended** | Seeded so Superadmin Tenants shows a suspended row. Clinic login is **rejected** (403). Password would be `Lumera@2026` after reinstate. Not shown in the login picker. |

Pack-id smoke aliases (same password; seeded by `#56`, listed in the login demo picker):

| Email | Pack |
|---|---|
| `gp.doctor@lumera.me` | `gp` |
| `physio.doctor@lumera.me` | `physio` |
| `dentist.doctor@lumera.me` | `dentist` |
| `spa.doctor@lumera.me` | `spa_salon` |
