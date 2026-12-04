import type { AppSpec } from "@contracts/domains/projects/api-components";

const location = { accountId: "000000000000", region: "us-east-1" };

export const exampleAwsAppSpec = {
  id: "example-orders-app",
  resources: [
    { id: "list-orders", kind: "lambda-function", name: "List orders function" },
    { id: "orders-queue", kind: "sqs-queue", name: "Orders queue" },
    { id: "orders-bus", kind: "eventbridge-bus", name: "Orders event bus" },
    { id: "order-workflow", kind: "step-functions-state-machine", name: "Order workflow" },
    { id: "inventory-listener", kind: "alb-listener", name: "Inventory ALB listener", ...location },
    { id: "services-link", kind: "vpc-link", name: "Services VPC link", ...location },
  ],
  apis: [{
    id: "orders-api",
    kind: "api-gateway",
    name: "Example Orders API",
    ...location,
    routes: [
      { method: "GET", path: "/orders", integration: { kind: "lambda-proxy", targetId: "list-orders" } },
      { method: "POST", path: "/orders", integration: { kind: "sqs-send-message", targetId: "orders-queue" } },
      { method: "POST", path: "/orders/events", integration: { kind: "eventbridge-put-events", targetId: "orders-bus" } },
      { method: "POST", path: "/orders/{id}/fulfillment", integration: { kind: "step-functions-start-execution", targetId: "order-workflow" } },
      {
        method: "GET",
        path: "/inventory/{id}",
        integration: { kind: "private-http-proxy", targetId: "inventory-listener", vpcLinkId: "services-link" },
      },
    ],
  }],
} satisfies AppSpec;
