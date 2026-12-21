import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from "./demoAccounts.ts";
import {
  clinicianHomeView,
  clinicianRxSpecialty,
  registrationSpecialty,
  resolveRxModule,
  workflowFingerprint,
  workflowForUser,
} from "./specialtyWorkflow.ts";
import type { AppUser } from "../types.ts";

function fakeUser(email: string, specialty: string, role: AppUser["role"] = "doctor"): AppUser {
  return {
    id: `id-${email}`,
    email,
    name: email,
    role,
    status: "active",
    phone: "",
    lastLogin: null,
    createdAt: "",
    specialty,
    isDemoWorkspace: true,
  };
}

describe("specialty workflow packs", () => {
  it("keeps one shared demo password", () => {
    assert.equal(DEMO_PASSWORD, "Lumera@2026");
    assert.ok(DEMO_ACCOUNTS.some((a) => a.email === "dentist@lumera.me"));
    assert.ok(DEMO_ACCOUNTS.some((a) => a.email === "physio@lumera.me"));
    assert.ok(DEMO_ACCOUNTS.some((a) => a.email === "therapist@lumera.me"));
    assert.ok(DEMO_ACCOUNTS.some((a) => a.email === "wellness@lumera.me"));
    assert.ok(DEMO_ACCOUNTS.some((a) => a.email === "consultant@lumera.me"));
    const allowed = new Set(["", "gp", "physio", "dentist", "spa_salon", "therapist", "consultant"]);
    for (const acct of DEMO_ACCOUNTS) {
      assert.ok(allowed.has(acct.specialty), `${acct.email} specialty=${acct.specialty}`);
    }
  });

  it("does not collapse spa / physio / dentist / GP into one pack", () => {
    const gp = workflowForUser(fakeUser("doctor@lumera.me", "gp"));
    const dentist = workflowForUser(fakeUser("dentist@lumera.me", "dentist"));
    const physio = workflowForUser(fakeUser("physio@lumera.me", "physio"));
    const spa = workflowForUser(fakeUser("wellness@lumera.me", "spa_salon"));
    const therapist = workflowForUser(fakeUser("therapist@lumera.me", "therapist"));
    const consultant = workflowForUser(fakeUser("consultant@lumera.me", "consultant"));

    assert.equal(gp.kind, "medical");
    assert.equal(dentist.kind, "dental");
    assert.equal(physio.kind, "physio");
    assert.equal(spa.kind, "wellness");
    assert.equal(therapist.kind, "therapy");
    assert.equal(consultant.kind, "consultant");

    assert.equal(spa.showMedicalRx, false);
    assert.equal(consultant.showMedicalRx, false);
    assert.equal(therapist.showMedicalRx, false);
    assert.equal(physio.showMedicalRx, true);
    assert.equal(dentist.rxModule, "Dental Surgery");
    assert.equal(clinicianHomeView(fakeUser("wellness@lumera.me", "spa_salon")), "wellness");
    assert.equal(clinicianHomeView(fakeUser("therapist@lumera.me", "therapist")), "therapy-session");
    assert.equal(clinicianHomeView(fakeUser("dentist@lumera.me", "dentist")), "dental-chart");
    assert.equal(clinicianHomeView(fakeUser("physio@lumera.me", "physio")), "physio-session");

    const homes = new Set([gp.homeView, dentist.homeView, physio.homeView, spa.homeView, therapist.homeView, consultant.homeView]);
    assert.equal(homes.size, 6, "each vertical must land a different role-home");

    const fingerprints = [gp, dentist, physio, spa, therapist, consultant].map(workflowFingerprint);
    for (let i = 0; i < fingerprints.length; i++) {
      for (let j = i + 1; j < fingerprints.length; j++) {
        assert.notDeepEqual(fingerprints[i], fingerprints[j], "packs must differ by workflow, not titles");
      }
    }
    assert.equal(gp.noteKind, "medical-rx");
    assert.equal(physio.noteKind, "physio-plan");
    assert.equal(dentist.noteKind, "dental-chart");
    assert.equal(spa.noteKind, "service-ticket");
    assert.equal(gp.billingLens, "consult-and-pharmacy");
    assert.equal(physio.billingLens, "session-and-package");
    assert.equal(dentist.billingLens, "procedure-fee");
    assert.equal(spa.billingLens, "service-and-package");
    assert.equal(gp.formularyLens, "who-eml");
    assert.equal(physio.formularyLens, "rehab-exercises");
    assert.equal(dentist.formularyLens, "dental-materials");
    assert.equal(spa.formularyLens, "salon-menu");
    assert.ok(!physio.intakeFields.some((f) => gp.intakeFields.some((g) => g.key === f.key)));
    assert.ok(!dentist.intakeFields.some((f) => gp.intakeFields.some((g) => g.key === f.key)));
    assert.ok(!spa.intakeFields.some((f) => gp.intakeFields.some((g) => g.key === f.key)));
  });

  it("treats cardio/derma/peds as GP pack config, not forked verticals", () => {
    const gp = workflowForUser(fakeUser("doctor@lumera.me", "gp"));
    const cardioPack = workflowForUser(fakeUser("cardiology@lumera.me", "Cardiology"));
    const dermaPack = workflowForUser(fakeUser("dermatology@lumera.me", "Dermatology"));
    assert.equal(cardioPack.kind, "medical");
    assert.equal(cardioPack.homeView, gp.homeView);
    assert.equal(cardioPack.noteKind, gp.noteKind);
    assert.equal(cardioPack.billingLens, gp.billingLens);
    assert.equal(cardioPack.queueSemantics, gp.queueSemantics);
    assert.equal(cardioPack.id, "gp");
    assert.equal(dermaPack.id, "gp");
    assert.equal(dermaPack.kind, "medical");
  });

  it("lands role-homes: receptionist dashboard, GP pack home, specialty clinic admins", () => {
    const reception = fakeUser("receptionist@lumera.me", "", "receptionist");
    reception.practiceType = "individual";
    assert.equal(clinicianHomeView(reception), "welcome");

    const gp = fakeUser("doctor@lumera.me", "gp");
    gp.practiceType = "individual";
    assert.equal(clinicianHomeView(gp), "gp-home");
    assert.equal(workflowForUser(gp).kind, "medical");
    assert.equal(workflowForUser(gp).homeView, "gp-home");

    const clinicAdmin = fakeUser("clinic.admin@lumera.me", "gp", "CLINIC_ADMIN");
    clinicAdmin.practiceType = "polyclinic";
    assert.equal(clinicianHomeView(clinicAdmin), "gp-home");

    const physioAdmin = fakeUser("physio.admin@example.test", "physio", "CLINIC_ADMIN");
    physioAdmin.practiceType = "individual";
    assert.equal(clinicianHomeView(physioAdmin), "physio-session");

    const dentalAdmin = fakeUser("dental.admin@example.test", "dentist", "polyclinic_admin");
    dentalAdmin.practiceType = "polyclinic";
    assert.equal(clinicianHomeView(dentalAdmin), "dental-chart");
  });

  it("maps specialty strings onto existing Rx modules", () => {
    assert.equal(resolveRxModule("dentist"), "Dental Surgery");
    assert.equal(resolveRxModule("Physio"), "Physiotherapy & Rehabilitation");
    assert.equal(resolveRxModule("spa"), "Wellness & Spas");
    assert.equal(resolveRxModule("gp"), "General Medicine");
    assert.equal(resolveRxModule("Veterinary"), "Veterinary");
    assert.equal(resolveRxModule("vet"), "Veterinary");
    assert.equal(resolveRxModule("Homeopathy"), "Homeopathy");
    assert.equal(resolveRxModule("Homoeopathy"), "Homeopathy");
    assert.equal(resolveRxModule("BHMS"), "Homeopathy");
  });

  it("keeps homeopathy on the gp pack with classical case-taking intake fields", () => {
    const hom = workflowForUser(fakeUser("homeopathy@lumera.me", "gp"));
    assert.equal(hom.id, "gp");
    assert.equal(hom.kind, "medical");
    assert.equal(hom.rxModule, "Homeopathy");
    assert.equal(clinicianRxSpecialty(fakeUser("homeopathy@lumera.me", "gp")), "Homeopathy");
    const registered = registrationSpecialty("Homeopathy");
    assert.equal(registered.ok, true);
    if (registered.ok) {
      assert.equal(registered.packId, "gp");
      assert.equal(registered.moduleLabel, "Homeopathy");
    }
  });

  it("keeps veterinary on the gp pack, with animal intake fields", () => {
    const vet = workflowForUser(fakeUser("vet.clinic@example.com", "Veterinary"));
    assert.equal(vet.id, "gp");
    assert.equal(vet.kind, "medical");
    assert.equal(vet.rxModule, "Veterinary");
    assert.deepEqual(
      vet.intakeFields.map((field) => field.key),
      ["chiefComplaint", "species", "breed", "ownerName"]
    );
    assert.equal(clinicianRxSpecialty(fakeUser("vet.clinic@example.com", "gp"), "Veterinary"), "Veterinary");
    assert.equal(clinicianRxSpecialty(fakeUser("new.clinic@example.com", "gp")), "General Medicine");
    const registered = registrationSpecialty("Veterinary");
    assert.equal(registered.ok, true);
    if (registered.ok) {
      assert.equal(registered.packId, "gp");
      assert.equal(registered.moduleLabel, "Veterinary");
    }
    assert.equal(registrationSpecialty("not-a-real-specialty").ok, false);
  });

  it("resolves demo and new-user logins to the matching Rx module, not pack-id gp", () => {
    assert.equal(clinicianRxSpecialty(fakeUser("cardiology@lumera.me", "gp")), "Cardiology");
    assert.equal(clinicianRxSpecialty(fakeUser("dermatology@lumera.me", "gp")), "Dermatology");
    assert.equal(clinicianRxSpecialty(fakeUser("orthopedics@lumera.me", "gp")), "Orthopedics");
    assert.equal(clinicianRxSpecialty(fakeUser("physio@lumera.me", "physio")), "Physiotherapy & Rehabilitation");
    assert.equal(clinicianRxSpecialty(fakeUser("dentist@lumera.me", "dentist")), "Dental Surgery");
    assert.equal(clinicianRxSpecialty(fakeUser("doctor@lumera.me", "gp")), "General Medicine");
    assert.equal(clinicianRxSpecialty(fakeUser("new.clinic@example.com", "gp")), "General Medicine");
    assert.equal(clinicianRxSpecialty(fakeUser("new.physio@example.com", "physio")), "Physiotherapy & Rehabilitation");
  });
});
