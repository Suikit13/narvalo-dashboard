"""Comparateur : différences réelles entre deux analyses, sans fausses alertes."""
import copy
import unittest

from harness import ServerCase, server


def snapshot():
    """Usine minimale : deux constructeurs superposés, deux fondations et un poteau."""
    infos = [{"name": "Constructeur", "cls": "Build_ConstructorMk1_C", "type": "machine", "recipe": "Fer", "active": True, "potential": 1.0} for _ in range(2)]
    power = {"points": [5, 5, 0], "classes": [{"cls": "Build_PowerPole_C", "name": "Poteau"}]}
    empty = {"points": [], "classes": []}
    keys = ("productionMW", "consumptionMW", "balanceMW", "usagePct", "generatorActive", "generatorCount", "consumerActive", "consumerCount",
            "batteryMWh", "activeRecipeMachines", "transformTotal", "mapPoints", "wires", "resourcesConsumed")
    return {
        "meta": {}, "summary": dict.fromkeys(keys, 0), "electricity": {}, "resources": {"recipes": [], "consumption": []},
        "map": {
            "infos": infos, "clusters": [], "lines": {},
            "layers": {"machines": {"points": [10, 10, 0, 10, 10, 1]}, "generators": {"points": []}, "power": power, "logistics": empty, "transport": empty},
            "v3": {"machines": [[0, 0, 2], [8, 0, 2]], "generators": [], "power": [[0, 0, 3]],
                   "sizes": [[8, 8, 1], [8, 8, 4], [8, 10, 8], [1, 1, 7]],
                   "foundations": [[0, 0, 0, 0, 0], [8, 0, 0, 1, 0]], "walls": [[0, 0, 4, 1, 90]]},
        },
    }


class CompareTest(ServerCase):
    def compare(self, a, b):
        for sid, data in (("a", a), ("b", b)):
            server.write_json(server.snapshot_dir(sid) / "dashboard-data.json", data)
        server.write_json(server.INDEX_FILE, {"active": "a", "saves": [{"id": "a", "name": "A"}, {"id": "b", "name": "B"}]})
        self.patch(snapshot_exists=lambda _sid: True)
        status, res = server.api_compare("a", "b")
        self.assertEqual(status, 200, res)
        return res

    def counts(self, res):
        m = res["machines"]
        return (m["addedCount"], m["removedCount"], m["modifiedCount"]), {k: (v["added"], v["removed"]) for k, v in res["layers"].items()}

    def test_same_factory_has_no_difference(self):
        machines, layers = self.counts(self.compare(snapshot(), snapshot()))
        self.assertEqual(machines, (0, 0, 0))
        self.assertEqual(set(layers.values()), {(0, 0)})

    def test_size_numbering_is_not_a_difference(self):
        """v3.sizes est numéroté dans l'ordre de découverte, propre à chaque fichier."""
        b = snapshot()
        v3 = b["map"]["v3"]
        v3["sizes"][0], v3["sizes"][1] = v3["sizes"][1], v3["sizes"][0]
        for key in ("foundations", "walls"):
            for e in v3[key]:
                e[3] = 1 - e[3]
        self.assertEqual(set(self.counts(self.compare(snapshot(), b))[1].values()), {(0, 0)})

    def test_changed_recipe_is_reported(self):
        b = snapshot()
        b["map"]["infos"][0]["recipe"] = "Cuivre"
        res = self.compare(snapshot(), b)
        self.assertEqual(self.counts(res)[0], (0, 0, 1))
        self.assertEqual(res["machines"]["modified"][0]["changes"], [["Recette", "Fer", "Cuivre"]])

    def test_machine_removed_from_a_stack(self):
        b = snapshot()
        b["map"]["layers"]["machines"]["points"] = [10, 10, 0]
        b["map"]["v3"]["machines"] = [[0, 0, 2]]
        self.assertEqual(self.counts(self.compare(snapshot(), b))[0], (0, 1, 0))

    def test_foundations_grouped_by_type(self):
        b = copy.deepcopy(snapshot())
        b["map"]["v3"]["foundations"] += [[16, 0, 0, 0, 0], [24, 0, 0, 0, 0]]
        layer = self.compare(snapshot(), b)["layers"]["foundations"]
        self.assertEqual((layer["added"], layer["removed"]), (2, 0))
        self.assertEqual([(r["name"], r["added"]) for r in layer["rows"]], [("Fondation", 2)])


if __name__ == "__main__":
    unittest.main()
