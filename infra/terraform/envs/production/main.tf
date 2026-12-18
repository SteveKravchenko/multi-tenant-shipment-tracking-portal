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
      Environment = "production"
      ManagedBy   = "terraform"
    }
  }
}

module "environment" {
  source = "../../modules/environment"

  name        = "production"
  base_domain = var.base_domain
  dns_zone_id = var.dns_zone_id
  vpc_cidr    = "10.40.0.0/16"

  instance_type               = var.instance_type
  db_instance_class           = var.db_instance_class
  db_multi_az                 = true
  db_backup_retention_days    = 14
  db_max_allocated_storage_gb = 200
  deletion_protection         = true
  log_retention_days          = 90

  staff_google_domain = var.staff_google_domain

  email_domain          = var.email_domain
  mail_from             = var.mail_from
  create_email_identity = var.create_email_identity

  legacy_hostnames = var.legacy_hostnames
  legacy_zone_id   = var.legacy_zone_id

  app_config  = var.app_config
  alarm_email = var.alarm_email
}
