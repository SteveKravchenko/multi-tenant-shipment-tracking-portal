data "aws_region" "current" {}
data "aws_caller_identity" "current" {}

locals {
  prefix         = "portal-${var.name}"
  ssm_path       = "/portal/${var.name}"
  account_id     = data.aws_caller_identity.current.account_id
  region         = data.aws_region.current.region
  legacy         = length(var.legacy_hostnames) > 0
  legacy_zone_id = var.legacy_zone_id != "" ? var.legacy_zone_id : var.dns_zone_id
}
