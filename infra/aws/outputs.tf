output "url" {
  value = "https://${aws_cloudfront_distribution.main.domain_name}"
}

# Copied into GitHub repository variables for the deploy workflow. None of these are secret.
output "github_variables" {
  value = {
    AWS_DEPLOY_ROLE     = aws_iam_role.deploy.arn
    AWS_DEMO_URL        = "https://${aws_cloudfront_distribution.main.domain_name}"
    AWS_DISTRIBUTION_ID = aws_cloudfront_distribution.main.id
    AWS_IMAGE           = aws_ecr_repository.api.repository_url
    AWS_NAME            = var.name
    AWS_WEB_BUCKET      = aws_s3_bucket.web.bucket
  }
}
