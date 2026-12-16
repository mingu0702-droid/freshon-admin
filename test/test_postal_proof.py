import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from opsmap_postal_proof import verify_building


def updated(row, index, value):
    result = row.copy()
    result[index] = value
    return result


class PostalEvidence(unittest.TestCase):
    def setUp(self):
        r, b = [''] * 26, [''] * 39
        r[0], r[1], r[3] = '12345', '가상도', '합성시 모의구'
        r[7], r[8], r[10:13] = '2' * 12, '합성로', ['0', '12', '3']
        r[13], r[15], r[16:18] = '1' * 25, '첫건물', ['3' * 10, '합성동']
        r[20:24] = ['0', '5', '', '2']
        b[17], b[20], b[22:24] = r[16], '1', ['5', '2']
        b[25:31] = [r[7], r[8], '12', '3', r[13], r[15]]
        b[33], b[37:39] = r[0], ['127', '37']
        self.r, self.b = r, b
        self.other = updated(updated(r, 13, '4' * 25), 15, '둘건물')

    def check(self, key='가상도합성시모의구합성로12-3', lot=False, postal='12345', rows=None, data=None, hints=()):
        return verify_building(key, lot, postal, hints, rows or [self.r], {self.r[13]:data or [self.b]})

    def test_same_id(self):
        self.assertEqual(self.check(rows=[self.r, self.r], data=[self.b, self.b]), ('EXACT', (self.r[13], (37, 127))))

    def test_address_fallback(self):
        from opsmap_address_representatives import address_review
        self.b[19] = '3' * 10 + '100050002'
        t = dict(key='가상도합성시모의구합성로12-3', lot=False, postal='12345')
        def decide(row, other, target=t):
            return address_review(target, [self.r, other], {self.r[13]: [row]})[1]
        self.assertEqual(decide(self.b, self.other)['scope'], 'ROAD')
        self.assertEqual(decide(self.b, self.other, dict(t, lot=True, key='가상도합성시모의구합성동5-2'))['scope'], 'LOT')
        self.assertIsNone(decide(self.b, updated(self.other, 21, '6')))
        self.assertIsNone(decide(self.b, self.other, dict(t, postal='12346')))
        for i in (17, 19, 20, 22, 23, 25, 26, 27, 28, 29, 33, 37, 38):
            self.assertIsNone(decide(updated(self.b, i, '0'), self.other))

    def test_representative_is_an_observed_point(self):
        from opsmap_address_representatives import choose_observation
        a, b, c = (37, 127), (37, 127.0001), (37, 127.0008)
        self.assertEqual(choose_observation({a: 40, b: 1, c: 1})[0], b)
        self.assertEqual(choose_observation({c: 1, b: 1, a: 40})[0], b)
        self.assertIsNone(choose_observation({}))

    def test_ambiguous(self):
        for rows in ([self.r, self.other], [self.other, self.r]):
            self.assertEqual(self.check(rows=rows), ('MULTIPLE', None))

    def test_exact_building_name(self):
        self.assertEqual(self.check(rows=[self.r, self.other], hints={'첫건물'})[0], 'NAMED')
        self.assertEqual(self.check(rows=[self.r, self.other], hints={'첫건물'},
                                    data=[updated(self.b, 30, '둘건물')]), ('NAME_CONFLICT', None))

    def test_disagreeing_address(self):
        for i in (17, 20, 22, 23, 25, 26, 27, 28, 29, 33, 37, 38):
            self.assertIsNone(self.check(data=[self.b, updated(self.b, i, '0')])[1])

    def test_multiple_points(self):
        self.assertEqual(self.check(data=[self.b, updated(self.b, 37, '127.000001')]), ('POINT_CONFLICT', None))

    def test_lot(self):
        self.assertEqual(self.check('합성시모의구합성동5-2', True)[0], 'ZIP_SCOPE')
        for address in ('합성시모의구합성동산5-2', '합성시모의구합성동5', '가상도합성시다른구합성동5-2'):
            self.assertIsNone(self.check(address, True)[1])

    def test_partial(self):
        key = '가상도합성시합성로12-3'
        self.assertEqual(self.check(key)[0], 'ZIP_SCOPE')
        for postal in ('', '12344'):
            self.assertIsNone(self.check(key, postal=postal)[1])
        self.assertIsNone(self.check(key, rows=[self.r, self.other], hints={'첫건물'})[1])

    def test_incomplete(self):
        for i in (0, 7, 10, 13, 16, 20, 21):
            self.assertIsNone(self.check(rows=[updated(self.r, i, '')])[1])


if __name__ == '__main__':
    unittest.main()
