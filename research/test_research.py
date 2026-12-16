import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from io import BytesIO
import evaluate as e
import infer


class TestMethods(unittest.TestCase):
    def setUp(self):
        self.rows, self.gold, self.pairs = e.dataset()

    def test_exact_reproduction(self):
        self.assertEqual(e.run(), e.load(e.HERE / "results.json"))
        self.assertEqual(len(self.rows), 16)
        self.assertEqual(e.run()["clause"]["failed_pairs"], [5,6,7])

    def test_refusal(self):
        a = e.score(self.gold,self.pairs,{i:e.REVIEW for i in self.rows})
        self.assertEqual((a["correct"],a["coverage"],a["both_correct"],a["review"]),(0,0,0,16))
        self.assertIsNone(a["false_share_of_prompts"])

    def test_missing_and_bad_quotes(self):
        i = next(iter(self.rows))
        out,bad = e.validate(self.rows,{i:dict(decision=e.YES,quote="伪造原文")})
        self.assertEqual(bad,[i])
        self.assertEqual(e.score(self.gold,self.pairs,out)["error"],16)

    def test_quote_filter(self):
        i = next(iter(self.rows))
        with tempfile.TemporaryDirectory() as d:
            p = Path(d)/"answers.json"
            p.write_text(json.dumps({i:dict(decision=e.YES,quote="伪造")}))
            results = e.run(p)
            self.assertEqual(results["external_before_quote_check"]["error"],15)
            self.assertEqual(results["external"]["error"],16)

    def test_bad_input(self):
        for item in [{"fake":{}},{"240":{"decision":"yes","quote":""}}]:
            with self.assertRaises(ValueError):
                e.validate(self.rows,item)
        with self.assertRaises(ValueError):
            e.unique([("1",1),("1",2)])

    def test_oracle(self):
        out = {i:g["label"] for i,g in self.gold.items()}
        a = e.score(self.gold,self.pairs,out)
        self.assertEqual((a["tp"],a["fp"],a["both_correct"]),(8,0,8))

    def test_collector_stub(self):
        def stub(req,timeout):
            data=json.loads(req.data)
            self.assertEqual(set(json.loads(data["messages"][1]["content"])),{"target","report"})
            msg=json.dumps({"decision":"review","quote":""})
            return BytesIO(json.dumps({"model":data["model"],"choices":[{"finish_reason":"stop",
                "message":{"content":msg}}]}).encode())
        with tempfile.TemporaryDirectory() as d, patch("infer.request.build_opener") as op:
            op.return_value.open.side_effect=stub
            folder=Path(d)/"stub"
            self.assertEqual(infer.collect(folder),0)
            self.assertEqual(e.run(folder/"predictions.json")["external"]["review"],16)
            with self.assertRaises(FileExistsError):
                infer.collect(folder)

    def test_service_failure(self):
        with tempfile.TemporaryDirectory() as d, patch("infer.request.build_opener") as op:
            op.return_value.open.side_effect=OSError("test")
            folder=Path(d)/"stub"
            self.assertEqual(infer.collect(folder),16)
            self.assertEqual(e.run(folder/"predictions.json")["external"]["error"],16)


if __name__=="__main__":
    unittest.main()
