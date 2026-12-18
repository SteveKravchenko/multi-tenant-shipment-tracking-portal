terraform {
  required_version = ">= 1.10"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
  backend "s3" {}
}

provider "aws" {
  region = var.aws_region
  default_tags {
    tags = {
      Project     = "portal"
      Environment = "staging"
      ManagedBy   = "terraform"
    }
  }
}

module "environment" {
  source = "../../modules/environment"

  name        = "staging"
  base_domain = var.base_domain
  dns_zone_id = var.dns_zone_id
  vpc_cidr    = "10.41.0.0/16"

  instance_type               = var.instance_type
  db_instance_class           = var.db_instance_class
  db_multi_az                 = false
  db_backup_retention_days    = 7
  db_max_allocated_storage_gb = 50
  deletion_protection         = false
  log_retention_days          = 30

  staff_google_domain = var.staff_google_domain

  email_domain          = var.email_domain
  mail_from             = var.mail_from
  create_email_identity = var.create_email_identity

  legacy_hostnames = var.legacy_hostnames
  legacy_zone_id   = var.legacy_zone_id

  app_config  = var.app_config
  alarm_email = var.alarm_email
}
