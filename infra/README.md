# Boxy PLM on Google Cloud

This folder puts Boxy on Google Cloud so a team can use it with their own Google sign-in.

```
People  ->  Google sign-in (IAP)  ->  Cloud Run (Boxy server)  ->  Cloud SQL (PostgreSQL)
```

- **Cloud Run** runs the Boxy server. It scales to zero when nobody is using it.
- **Cloud SQL** holds the workspace in PostgreSQL, with daily backups and point-in-time recovery.
- **Identity-Aware Proxy (IAP)** makes everyone sign in with their Google account before any page loads. Two-step verification is whatever your Google Workspace enforces.
- **Terraform** creates all of it from the files in `terraform/`.
- **Cloud Build** builds the container and rolls it out, using `cloudbuild.yaml` and `infra/Dockerfile`.

Nothing in these files names a company, a project or a person. Every such value is a variable that you fill in.

## Status

These files were written and reviewed, but **not run**. Terraform, Docker and the gcloud tool are not installed on the Mac they were written on. Run `terraform validate` and `terraform plan` and read the plan before you apply. The sign-in logic itself is tested: run `node iap-check.mjs` from the project folder.

## What you need

- A Google Cloud project of your own with billing on. Use a new project, not one that belongs to an employer.
- Owner or Editor on that project, plus the `gcloud` and `terraform` tools.
- For Google sign-in without extra setup, the project should sit in a Google Workspace or Cloud Identity organization and the users should be in it. People outside the organization need a custom OAuth client. See Google's IAP documentation.

## What to fill in

Copy `terraform/terraform.tfvars.example` to `terraform/terraform.tfvars` and set:

| Setting | What it is |
|---|---|
| `project_id` | Your Google Cloud project id |
| `region` | Where it runs, for example `us-central1` |
| `admin_email` | The Google account of the first Boxy Admin |
| `members` | Who may pass Google sign-in. A Google group is easiest: `group:boxy-users@example.com` |
| `allowed_domain` | Optional. Accept only accounts from this Workspace domain |

## Deploy, step by step

Run these from `infra/terraform` unless a step says otherwise.

1. Sign in and choose the project.
   ```bash
   gcloud auth login && gcloud auth application-default login
   gcloud config set project YOUR_PROJECT_ID
   ```
2. Create the infrastructure. Read the plan before saying yes. The database takes about ten minutes.
   ```bash
   terraform init
   terraform validate
   terraform plan
   terraform apply
   ```
   The service starts with a placeholder image.
3. Build Boxy and roll it out. Terraform prints the exact command as `build_command`. Run it from the `plm-app` folder.
   ```bash
   terraform output -raw build_command
   ```
4. Open the address Terraform printed as `url`. Use that exact address. Sign in with the `admin_email` account. On first start Boxy creates its tables and loads the demo workspace.
5. In Boxy, open **Workspace, Permissions, People**. Add yourself with your email and the Admin role, then add each person with their email and role. Until you add yourself, the `admin_email` account borrows the built-in Admin seat.

## How sign-in works

1. IAP checks that the person is signed in to Google and is in `members`. Everyone else is stopped by Google and never reaches Boxy.
2. IAP adds a signed header to each request. Boxy checks the signature, the issuer, the expiry and that the header was made for this exact service.
3. Boxy matches the email to the People list. That decides the role.
4. Someone who passes Google sign-in but is not in the People list, or is disabled, sees a "No Boxy role yet" page and no data.

So access takes two keys: the Google group, and a role inside Boxy. Removing either one locks a person out. Disabling someone in People takes effect on their next click.

## Moving an existing workspace

To carry a local team workspace to the cloud instead of starting from the demo data, set the same database settings as the service (`CLOUD_SQL_INSTANCE`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`) through the Cloud SQL Auth Proxy and run `node hosted.mjs --migrate /path/to/verified.sqlite` before the first start. It refuses to overwrite existing tables. Access codes are not carried over. People sign in with Google and need an email in the People list.

## Costs and limits

- Expect roughly the price of one small Cloud SQL instance per month, plus a little for Cloud Run. Check the Google Cloud pricing calculator for your region.
- The service runs as one instance. That fits a team of about 40. Boxy keeps the workspace as one record, so it is not built for hundreds of people editing at once.
- The API and MCP tokens still work behind IAP, but the calling program must also pass Google sign-in. Send its Google identity token in the `Proxy-Authorization: Bearer` header and the Boxy token in `Authorization: Bearer`.
- The Terraform state holds the database password. Keep the state in a private bucket (see the commented `backend "gcs"` block in `versions.tf`).
- Approvals rely on IAP for identity. To make approvers sign in again before signing, set a re-authentication policy on the IAP resource. Boxy does not enforce that itself in this mode.
- Supplier sign-in with access codes is a local team mode feature and is not available here.
- This is one company's workspace. To serve several companies from one installation, see `saas/README.md`.

## Tear down a test

Set `deletion_protection = false` in `terraform.tfvars`, run `terraform apply`, then `terraform destroy`.
