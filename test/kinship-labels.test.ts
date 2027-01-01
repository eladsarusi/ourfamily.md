import { test } from "node:test";
import assert from "node:assert/strict";
import { kinshipLabel } from "../web/language";
import { label, relative } from "../web/common";
import { kinship, layout } from "../web/family-layout";
import { participantLabel } from "../web/event-display";
import { sample } from "../web/sample";

function inLanguage(lang: "he" | "en", fn: () => void) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { documentElement: { lang } },
  });
  try {
    fn();
  } finally {
    if (previous) Object.defineProperty(globalThis, "document", previous);
    else Reflect.deleteProperty(globalThis, "document");
  }
}

test("Hebrew kinship labels use the labelled person's recorded sex", () => {
  inLanguage("he", () => {
    const cases: [string, string, string, string][] = [
      ["Sibling", "אח", "אחות", "אח או אחות"],
      ["sibling", "אח", "אחות", "אח או אחות"],
      ["Child", "בן", "בת", "בן או בת"],
      ["child", "בן", "בת", "ילד או ילדה"],
      ["Parent", "אב", "אם", "הורה"],
      ["parent", "אב", "אם", "הורה"],
      ["partner", "בן זוג", "בת זוג", "בן או בת זוג"],
      ["spouse", "בעל", "אישה", "בן או בת זוג"],
      ["cousin", "בן דוד", "בת דודה", "בן או בת דוד/ה"],
      ["Aunt or uncle", "דוד", "דודה", "דודה או דוד"],
      ["Niece or nephew", "אחיין", "אחיינית", "אחיינית או אחיין"],
      ["Grandparent", "סב", "סבתא", "Grandparent"],
      ["Grandchild", "נכד", "נכדה", "Grandchild"],
      ["Guardian", "אפוטרופוס", "אפוטרופא", "אפוטרופוס"],
      ["witness", "עד", "עדה", "עד/ה"],
      ["Co-parent", "אב של ילד משותף", "אם של ילד משותף", "הורות משותפת"],
    ];
    for (const [generic, male, female, unknown] of cases) {
      assert.equal(kinshipLabel(generic, "male"), male);
      assert.equal(kinshipLabel(generic, "female"), female);
      assert.equal(kinshipLabel(generic), unknown);
    }
    assert.equal(kinshipLabel("Printer", "female"), "Printer");
  });
});

test("English kinship labels preserve neutral English terms and custom roles", () => {
  inLanguage("en", () => {
    for (const [generic, male, female] of [
      ["Sibling", "Brother", "Sister"],
      ["sibling", "brother", "sister"],
      ["Child", "Son", "Daughter"],
      ["Parent", "Father", "Mother"],
      ["spouse", "husband", "wife"],
      ["Aunt or uncle", "Uncle", "Aunt"],
      ["Niece or nephew", "Nephew", "Niece"],
      ["Grandparent", "Grandfather", "Grandmother"],
      ["Grandchild", "Grandson", "Granddaughter"],
      ["partner", "partner", "partner"],
      ["cousin", "cousin", "cousin"],
      ["Printer", "Printer", "Printer"],
      ["father", "father", "father"],
    ]) {
      assert.equal(kinshipLabel(generic, "male"), male);
      assert.equal(kinshipLabel(generic, "female"), female);
      assert.equal(kinshipLabel(generic), generic);
    }
  });
});

test("profiles, tree hover labels, via links and events describe the correct relative", () => {
  const g = structuredClone(sample);
  g.root = "rosa";
  g.people = [
    { id: "pa", name: "Rosa", sex: "male" },
    { id: "pb", name: "Marco", sex: "female" },
    { id: "pc", name: "Sibling" },
    { id: "pd", name: "Unknown" },
    { id: "pe", name: "Uncle", sex: "male" },
    { id: "pf", name: "Niece", sex: "female" },
  ];
  g.relationships = [
    { id: "1", kind: "parent", from: "pa", to: "pb" },
    { id: "2", kind: "parent", from: "pa", to: "pc" },
    { id: "3", kind: "parent", from: "pa", to: "pd" },
    { id: "4", kind: "sibling", from: "pb", to: "pc" },
  ];
  g.root = "pa";
  const people = new Map(g.people.map((p) => [p.id, p]));
  inLanguage("he", () => {
    assert.equal(kinshipLabel(label(g.relationships[0], "pa"), "female"), "בת");
    assert.equal(kinshipLabel(label(g.relationships[0], "pb"), "male"), "אב");
    for (const r of g.relationships) {
      const x = people.get(relative(r, r.from))!;
      assert.equal(
        kinshipLabel(label(r, r.from), x.sex),
        r.kind === "parent" ? (x.sex ? "בת" : "בן או בת") : "אח או אחות",
      );
    }
    const roles = kinship(g, "pa");
    assert.equal(
      kinshipLabel(roles.get("pb")!.title, people.get("pb")!.sex),
      "בת",
    );
    assert.equal(
      kinshipLabel(roles.get("pd")!.title, people.get("pd")!.sex),
      "בן או בת",
    );
    assert.equal(
      kinshipLabel(kinship(g, "pd").get("pb")!.title, people.get("pb")!.sex),
      "אחות",
    );

    // The via caption names the connected person, so use that person's sex.
    g.relationships = [{ id: "5", kind: "uncle_aunt", from: "pe", to: "pf" }];
    g.root = "pe";
    const via = layout(g, "pe").nodes.find((n) => n.id === "pf")!.via!;
    assert.equal(via.id, "pe");
    assert.equal(kinshipLabel(via.label, people.get(via.id)!.sex), "דוד");

    const event = {
      id: "e",
      kind: "memory" as const,
      people: ["pa", "pb", "pd"],
      text: "Family visit",
      roles: [
        { person: "pa", role: "parent" },
        { person: "pb", role: "child" },
        { person: "pd", role: "spouse" },
      ],
    };
    assert.equal(participantLabel(people.get("pa")!, event), "Rosa (אב)");
    assert.equal(participantLabel(people.get("pb")!, event), "Marco (בת)");
    assert.equal(
      participantLabel(people.get("pd")!, event),
      "Unknown (בן או בת זוג)",
    );
    // Names alone never determine the label.
    assert.equal(
      participantLabel(
        { id: "pd", name: "Rosa Marin" },
        {
          ...event,
        },
      ),
      "Rosa Marin (בן או בת זוג)",
    );
  });
});
