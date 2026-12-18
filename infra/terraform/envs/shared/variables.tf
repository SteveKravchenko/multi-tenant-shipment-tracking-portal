variable "aws_region" {
  type    = string
  default = "us-east-2"
}

variable "github_repository" {
  description = "owner/name of the GitHub repository allowed to deploy."
  type        = string
}

variable "ecr_repository_name" {
  type    = string
  default = "portal"
}

variable "create_github_oidc_provider" {
  description = "Set to false if the account already has the GitHub Actions OIDC provider."
  type        = bool
  default     = true
}
