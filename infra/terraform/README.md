# Infrastructure (Terraform)

```
envs/shared       ECR repository + GitHub OIDC deploy roles (apply first, once per account)
envs/staging      staging environment
envs/production   production environment
modules/environment   VPC, ALB, wildcard certificate and DNS, EC2 app host, RDS PostgreSQL 15,
                      S3 logos bucket, SES identity, SSM settings, logs and alarms
```

Setup, deploys and day-to-day operations: [docs/deployment.md](../../docs/deployment.md).

```bash
cd envs/staging
cp backend.hcl.example backend.hcl && cp terraform.tfvars.example terraform.tfvars
terraform init -backend-config=backend.hcl
terraform plan
```

CI runs `terraform fmt -check` and `terraform validate` for every stack on every push.
Commit `.terraform.lock.hcl` files after your first `terraform init` against the real
registry (`terraform providers lock -platform=linux_amd64 -platform=darwin_arm64`).
