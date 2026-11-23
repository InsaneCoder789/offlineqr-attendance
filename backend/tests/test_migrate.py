from __future__ import annotations

import unittest

from backend.app.migrate import split_statements


class SplitStatementsTest(unittest.TestCase):
    def test_respects_quotes_comments_and_dollar_blocks(self) -> None:
        sql = """
        -- a; comment
        ALTER TYPE t ADD VALUE 'A;B';
        DO $$ BEGIN PERFORM 1; PERFORM 2; END $$;
        CREATE TABLE x (a text DEFAULT 'it''s;fine');
        """
        parts = split_statements(sql)
        self.assertEqual(len(parts), 3)
        self.assertIn("'A;B'", parts[0])
        self.assertIn("PERFORM 2;", parts[1])
        self.assertIn("it''s;fine", parts[2])


if __name__ == "__main__":
    unittest.main()
