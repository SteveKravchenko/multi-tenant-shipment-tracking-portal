# Customer logos. Private: the app serves them itself, from each portal's own address.
resource "aws_s3_bucket" "logos" {
  bucket        = "${local.prefix}-logos-${local.account_id}"
  force_destroy = !var.deletion_protection
}

resource "aws_s3_bucket_ownership_controls" "logos" {
  bucket = aws_s3_bucket.logos.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_public_access_block" "logos" {
  bucket                  = aws_s3_bucket.logos.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "logos" {
  bucket = aws_s3_bucket.logos.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_versioning" "logos" {
  bucket = aws_s3_bucket.logos.id
  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "logos" {
  bucket = aws_s3_bucket.logos.id
  rule {
    id     = "expire-replaced-logos"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration {
      noncurrent_days = 90
    }
  }
}

data "aws_iam_policy_document" "logos_tls_only" {
  statement {
    sid     = "DenyInsecureTransport"
    effect  = "Deny"
    actions = ["s3:*"]
    resources = [
      aws_s3_bucket.logos.arn,
      "${aws_s3_bucket.logos.arn}/*",
    ]
    principals {
      type        = "*"
      identifiers = ["*"]
    }
    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "logos" {
  bucket     = aws_s3_bucket.logos.id
  policy     = data.aws_iam_policy_document.logos_tls_only.json
  depends_on = [aws_s3_bucket_public_access_block.logos]
}
