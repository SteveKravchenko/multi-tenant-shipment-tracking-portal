output "ecr_repository_url" {
  description = "GitHub variable ECR_REPOSITORY_URL."
  value       = aws_ecr_repository.portal.repository_url
}

output "deploy_role_staging_arn" {
  description = "GitHub variable AWS_DEPLOY_ROLE_STAGING."
  value       = aws_iam_role.deploy_staging.arn
}

output "deploy_role_production_arn" {
  description = "GitHub variable AWS_DEPLOY_ROLE_PRODUCTION."
  value       = aws_iam_role.deploy_production.arn
}
