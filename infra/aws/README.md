# AWS Portfolio Deployment

A temporary copy of the app on AWS, built to show the deployment and then removed. Render remains the staging host. Use synthetic data only.

**Rule:** the owner reviews the plan and the cost, then approves each `apply` and each `destroy`.

## Architecture

```mermaid
flowchart LR
  visitor[Visitor] -->|HTTPS| cf[CloudFront]
  cf -->|website| s3[(Private S3 bucket)]
  cf -->|"/api, /health, /ready"| alb[Internal load balancer]
  subgraph vpc[VPC, us-east-1]
    alb --> api[ECS Fargate, FastAPI]
    api --> db[(RDS PostgreSQL)]
  end
  ssm[Parameter Store] -->|secrets at start| api
  ecr[ECR] -->|image| api
  gha[GitHub Actions] -->|"OIDC, no stored keys"| ecr
  gha --> s3
```

- **Only CloudFront is public.** The S3 bucket is private, the load balancer is internal, and the database has no internet route.
- **No NAT gateway.** The API task has a public address for outbound traffic, which is cheaper. Its security group accepts traffic only from the load balancer.
- **One API task.** Sign-in limits are kept in memory. Deployments stop the old task first, so each one causes a short outage.
- **Secrets stay out of Terraform state.** Terraform generates them as ephemeral values and writes them straight to RDS and Parameter Store.

Known limits: CloudFront reaches the load balancer over HTTP inside AWS's private network, there is no web application firewall, and everything depends on a single database instance.

## Cost

On-demand prices for `us-east-1`, checked 2026-12-15. Taxes and any credits are not included.

| Resource | Price | Per day |
| --- | --- | --- |
| Application Load Balancer | $0.0225/hour, plus up to $0.008/hour at demo traffic | $0.54 to $0.73 |
| RDS `db.t4g.micro`, single zone | $0.016/hour | $0.38 |
| Fargate ARM, 0.25 vCPU and 0.5 GB | about $0.010/hour | $0.24 |
| Public IPv4 address for the API task | $0.005/hour | $0.12 |
| RDS storage, 20 GB | $0.115/GB-month | $0.08 |
| S3, ECR, CloudFront, logs | Demo traffic | Cents |
| **Total** | | **About $1.40 to $1.60** |

That is about **$42 to $48 if left running for a month**, so tear it down when the evidence is captured. The budget emails at 50% and 100% of $10. Budget data can lag by several hours, and **a budget does not stop spending**.

Sources: [Fargate](https://aws.amazon.com/fargate/pricing/), [load balancing](https://aws.amazon.com/elasticloadbalancing/pricing/), [IPv4](https://aws.amazon.com/vpc/pricing/), and the [RDS price list](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonRDS/current/us-east-1/index.csv).

## Deploy

Needs Terraform 1.11 or later, the AWS CLI 2.32 or later, and an AWS sign-in that can create these resources. Run the Terraform commands in this folder, in Git Bash.

1. Sign in, and confirm it is the right account:

   ```bash
   aws login
   aws sts get-caller-identity
   ```

   Then give Terraform a profile that refreshes those credentials during long runs:

   ```bash
   aws configure set credential_process "aws configure export-credentials --profile default --format process" --profile cashflow-terraform
   export AWS_PROFILE=cashflow-terraform
   ```

   Run the `export` line again in each new terminal. To sign in again later, use `aws login --profile default`.

2. Create `terraform.tfvars` with `budget_email = "you@example.com"`. Git ignores this file.
3. Save and review the plan:

   ```bash
   terraform init
   terraform plan -out=demo.tfplan
   ```

4. **After approval**, apply exactly that plan. CloudFront and RDS can take 15 to 30 minutes.

   ```bash
   terraform apply demo.tfplan
   ```

5. Copy the settings the workflow needs into GitHub. Three contain the AWS account number, so they are stored as secrets to keep it out of the public logs:

   ```bash
   settings=$(terraform output -json github_variables | python -c "import json,sys; [print(f'{k}={v}') for k,v in json.load(sys.stdin).items()]")
   echo "$settings" | grep -E 'ROLE|IMAGE|BUCKET' | gh secret set -f -
   echo "$settings" | grep -vE 'ROLE|IMAGE|BUCKET' | gh variable set -f -
   ```

6. Deploy the app from `master`. The API stays down until this first run pushes an image. The workflow finishes by running the E2E tests against AWS.

   ```bash
   gh workflow run deploy-aws.yml --ref master
   ```

**Keep `terraform.tfstate` until teardown is verified.** It is the only record of what to delete.

If the apply says the GitHub OIDC provider already exists, the account has one from another project. Do not import it, because teardown would then delete it. Instead, replace the `aws_iam_openid_connect_provider` resource in `deploy_access.tf` with a `data` source of the same type, and plan again.

If an apply fails partway, run `plan` again. If the database was created but `/cashflow-demo/database-url` was not, add `-var secrets_version=2` to every later plan so both get the same new password.

## Result, 2026-12-15

Terraform created all 44 resources in 14 minutes. The [first deployment](https://github.com/mscott9160-web/cash-flow-simulator/actions/runs/49644171933) signed in through OIDC, deployed the app, and passed all five E2E tests against AWS.

| Sample plan on AWS | After applying the recommendation |
| --- | --- |
| ![Projection with three negative days](../../docs/images/aws-before.png) | ![Projection with no negative days](../../docs/images/aws-after.png) |

Checked on the running deployment:

- Direct requests to the S3 bucket and the API task were refused. The load balancer is internal and the database is not publicly accessible.
- Terraform state contains no database password or sign-in secret.
- Sending a different made-up `X-Client-IP` each time did not avoid the sign-in limit. The 11th attempt was refused.
- A second plan showed no changes.
- The image scan reported 16 high-severity findings, all in Debian packages from the base image. The `Dockerfile` now installs Debian's security updates when it builds, which fixes those that have an update available.

The actual cost will be added after teardown.

## Evidence To Capture

- `terraform output url`, with screenshots of the sample plan before and after **Apply**.
- The successful **Deploy AWS Demo** run, including its E2E step.
- The ECS service with one healthy task, and the CloudFront distribution. Hide the account number.
- The actual cost in Cost Explorer, which can take a day to appear.

## Teardown

1. Review what will be deleted:

   ```bash
   terraform plan -destroy -out=destroy.tfplan
   ```

2. **After approval**, delete it. CloudFront can take 15 minutes or more.

   ```bash
   terraform apply destroy.tfplan
   ```

   The database is deleted without a final snapshot. If the run stops partway, plan and apply again.

   If deleting the VPC fails with `DependencyViolation`, CloudFront may not have removed its own security group yet. Wait 15 minutes and repeat steps 1 and 2. If it still fails, delete the group named `CloudFront-VPCOrigins-Service-SG` in this VPC from the EC2 console, then repeat.

3. Confirm nothing is left:

   ```bash
   terraform state list
   aws resourcegroupstaggingapi get-resources --region us-east-1 --tag-filters Key=Project,Values=cashflow-demo --query 'ResourceTagMappingList[].ResourceARN'
   aws rds describe-db-instances --region us-east-1 --query 'DBInstances[].DBInstanceIdentifier'
   aws elbv2 describe-load-balancers --region us-east-1 --query 'LoadBalancers[].LoadBalancerName'
   aws cloudfront list-distributions --query 'DistributionList.Items[].Comment'
   ```

   The first command should print nothing, and the others should not list anything from this demo. The tag search can show deleted resources for a while, so trust the direct checks.

4. Remove the GitHub settings:

   ```bash
   for v in AWS_DEPLOY_ROLE AWS_IMAGE AWS_WEB_BUCKET; do gh secret delete "$v"; done
   for v in AWS_DEMO_URL AWS_DISTRIBUTION_ID AWS_NAME; do gh variable delete "$v"; done
   ```

5. Check the bill again two days later.
