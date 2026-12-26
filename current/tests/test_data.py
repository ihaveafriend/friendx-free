from copy import deepcopy
import json
from unittest import TestCase
from unittest.mock import patch
from scripts import manage


class Offers(TestCase):
    def setUp(self):
        self.rows = json.loads(manage.DATA.read_text())
        self.now = '2030-01-01 00:00'

    def test_expiry_at_beijing_midnight(self):
        row = self.rows[0]
        row['deadline_bj'] = self.now
        manage.validate([row], '2029-12-31 23:59')
        self.assertEqual(row['status'], 'active')
        manage.validate([row], self.now)
        self.assertEqual(row['status'], 'expired')

    def test_invalid_data(self):
        row = self.rows[0]
        for field, value in [('official_url', 'https://example.org'),
                             ('source_url', 'javascript:void(0)'),
                             ('title', ''), ('need_card', 'false'),
                             ('deadline_bj', '2029-02-29 23:59'),
                             ('verdict', 'unknown')]:
            with self.subTest(field=field), self.assertRaises(ValueError):
                manage.validate([dict(row, **{field: value})], self.now)
        with self.assertRaises(ValueError):
            manage.validate([row, deepcopy(row)], self.now)
        with self.assertRaises(ValueError):
            manage.validate([dict(row, verdict='worth', region_limit='待核实')], self.now)

    def test_failed_import_never_saves(self):
        with patch.object(manage, 'check_official', side_effect=[None, ValueError()]), patch.object(manage, 'save') as save:
            with self.assertRaises(ValueError):
                manage.run('import', None)
            save.assert_not_called()

    def test_approved_hosts_and_fields(self):
        self.assertTrue(manage.validate(self.rows, manage.now_bj()))
