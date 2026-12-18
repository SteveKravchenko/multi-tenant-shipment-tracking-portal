# App settings live in SSM Parameter Store under /portal/<env>/. The deploy script turns them
# into the containers' environment. Secrets are created as placeholders only: set them with
#   aws ssm put-parameter --overwrite --type SecureString --name /portal/<env>/TMS_API_KEY --value ...
locals {
  managed_config = {
    NODE_ENV            = "production"
    PORTAL_BASE_DOMAIN  = var.base_domain
    PUBLIC_URL_SCHEME   = "https"
    TRUST_PROXY_HOPS    = "1"
    COOKIE_SECURE       = "true"
    STORAGE_DRIVER      = "s3"
    S3_BUCKET           = aws_s3_bucket.logos.bucket
    AWS_REGION          = local.region
    MAIL_FROM           = var.mail_from
    STAFF_GOOGLE_DOMAIN = var.staff_google_domain
    DB_HOST             = aws_db_instance.this.address
    DB_PORT             = tostring(aws_db_instance.this.port)
    DB_NAME             = aws_db_instance.this.db_name
    DB_SECRET_ARN       = aws_db_instance.this.master_user_secret[0].secret_arn
  }
  config = merge(local.managed_config, var.app_config)
}

resource "aws_ssm_parameter" "config" {
  for_each = local.config
  name     = "${local.ssm_path}/${each.key}"
  type     = "String"
  value    = each.value
}

resource "aws_ssm_parameter" "secret" {
  for_each = toset(var.secret_names)
  name     = "${local.ssm_path}/${each.key}"
  type     = "SecureString"
  value    = "CHANGE_ME"
  lifecycle {
    # Real values are set outside Terraform and must never be overwritten by it.
    ignore_changes = [value]
  }
}
