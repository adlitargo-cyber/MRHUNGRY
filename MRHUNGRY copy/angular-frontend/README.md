# AngularFrontend

This project was generated using [Angular CLI](https://github.com/angular/angular-cli) version 21.2.9.

## Development server

To start a local development server, run:

```bash
ng serve
```

Once the server is running, open your browser and navigate to `http://localhost:4200/`. The application will automatically reload whenever you modify any of the source files.

## Code scaffolding

Angular CLI includes powerful code scaffolding tools. To generate a new component, run:

```bash
ng generate component component-name
```

For a complete list of available schematics (such as `components`, `directives`, or `pipes`), run:

```bash
ng generate --help
```

## Building

To build the project run:

```bash
ng build
```

This will compile your project and store the build artifacts in the `dist/` directory. By default, the production build optimizes your application for performance and speed.

## Cloudflare Pages with a local backend

The Angular production build is written to `dist/angular-frontend/browser`. API calls use `src/app/api-config.ts`: local browser hosts use `http://localhost:5001`, and all other hosts use the `TUNNEL_URL` constant. Set that constant to the active Cloudflare Quick Tunnel URL before building for Pages.

The backend allows local Angular development at port 4200 and HTTPS `*.pages.dev` origins. It uses an allowed request origin for payment returns when available; `FRONTEND_RETURN_URL` in the backend `.env` is only a fallback, so it does not need changing for normal Pages checkout. The Quick Tunnel URL changes when restarted; update `TUNNEL_URL`, rebuild, and redeploy after each restart. If Xendit webhooks are enabled, update the webhook endpoint to the new tunnel URL ending in `/api/payments/xendit/webhook`.

From the repository folder, start the backend:

```powershell
node server.js
```

In another terminal, start the temporary tunnel:

```powershell
cloudflared tunnel --url http://localhost:5001
```

From `angular-frontend`, build and deploy (create the Pages project with the same name if it does not exist):

```powershell
npm run build
npx wrangler pages deploy dist/angular-frontend/browser --project-name mrhungry-kitchen
```

After a PC restart, run the backend and tunnel commands again, copy the new `https://....trycloudflare.com` URL printed by `cloudflared`, replace the `TUNNEL_URL` value in `src/app/api-config.ts`, then run the build and deploy commands again.

## Running unit tests

To execute unit tests with the [Vitest](https://vitest.dev/) test runner, use the following command:

```bash
ng test
```

## Running end-to-end tests

For end-to-end (e2e) testing, run:

```bash
ng e2e
```

Angular CLI does not come with an end-to-end testing framework by default. You can choose one that suits your needs.

## Additional Resources

For more information on using the Angular CLI, including detailed command references, visit the [Angular CLI Overview and Command Reference](https://angular.dev/tools/cli) page.
