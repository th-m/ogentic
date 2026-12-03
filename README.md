# Ogentic

Run `npm ci` with Node.js 22.12 or newer, then `npm run dev`. The app listens on `http://127.0.0.1:4173`. Use `npm run build` and `npm start` to serve the production build.

## Design System

Open `/design-system` from the homepage to browse the public catalog. Use `npm run storybook` to develop stories with live reload on port 6006. Add stories under `apps/ogentic/web/stories` and configure controls in each story’s Storybook metadata. The Next.js build includes the static catalog automatically.

## Amplify Gen 3

Build locally with Docker, then upload the bundle to Amplify. Use an AWS CLI that supports `aws amplifygen3` and sign in to the `thom_mango_sandbox` profile.

```sh
npm run amplify:build
npm run amplify:deploy -- preview
```

The build uses the checked-out Git commit and packages Next.js and Storybook for Linux ARM64. Local environment files and uncommitted edits stay outside the bundle. The deploy command defaults to preview. After verifying preview, run `npm run amplify:deploy -- production` from the same commit to publish the same artifact. Amplify provides the Supabase variables at runtime.

Set `OGENTIC_AWS_CLI` if the Gen 3 CLI is outside your PATH. Set `OGENTIC_AWS_PROFILE` to use another profile for AWS account `396608773802`.

## Local CloudFormation IDE

1. With Docker Engine 28 or newer and Docker Compose available, run `npm run ide:up` from the checkout. The image build downloads the editor dependencies, validation tools, and CloudFormation schemas.
2. Run `npm run dev`, open `http://app.ogentic.localhost:4173/ide`, and choose **Launch local IDE**.
3. Open a sample template or use the integrated terminal to follow the workspace README. CloudFormation completions use cached `us-east-1` schemas. To apply language features to a new file, name it with `.template` or `.cfn` followed by `.yaml`, `.yml`, or `.json`.
4. Download any files you want to keep from the Explorer, then run `npm run ide:down`. Stopping the workbench clears its temporary filesystem.

The editor and terminal run offline in a container with access to the sample workspace. The gateway listens on loopback port 4174 and is reachable only from the same machine. The public `/ide` page provides local setup instructions.
