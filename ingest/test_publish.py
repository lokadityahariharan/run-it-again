"""Run: python3 -m unittest discover ingest"""
from __future__ import annotations
import unittest
from datetime import datetime, timezone

from publish import sign_v4


class SignV4Test(unittest.TestCase):
	def test_matches_aws_documented_example(self) -> None:
		# "Example: GET Object" from the AWS S3 Signature Version 4 docs.
		headers = sign_v4(
			"GET",
			"https://examplebucket.s3.amazonaws.com/test.txt",
			"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
			"AKIAIOSFODNN7EXAMPLE",
			"wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
			"us-east-1",
			datetime(2013, 5, 24, tzinfo=timezone.utc),
			{"Range": "bytes=0-9"},
		)
		self.assertEqual(headers["Authorization"], "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41")
		self.assertEqual(headers["x-amz-date"], "20130524T000000Z")


if __name__ == "__main__":
	unittest.main()
