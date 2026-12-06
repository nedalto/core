import {
    validateCommissionParams,
    validateDecommissionParams,
    validateGetInfoParams,
    validateGetParams,
    validateListParams,
} from "@nedalto/contract/node/schemas.ts";

import type { NodeUseCase } from "../use-cases/node.ts";
import type { NodeView } from "../views/node.ts";

export interface NodeHandlerDeps {
    readonly nodeView: NodeView;
    readonly nodeUseCase: NodeUseCase;
}

export const nodeHandlers = ({ nodeView, nodeUseCase }: NodeHandlerDeps) => ({
    "node.list": (params: unknown) => {
        validateListParams(params);
        return nodeView.list();
    },
    "node.get": (params: unknown) => {
        const { id } = validateGetParams(params);
        return nodeView.get(id);
    },
    "node.getInfo": (params: unknown) => {
        const { id } = validateGetInfoParams(params);
        return nodeView.getInfo(id);
    },
    "node.commission": (params: unknown) => {
        const { setupCode } = validateCommissionParams(params);
        return nodeUseCase.commission(setupCode);
    },
    "node.decommission": async (params: unknown) => {
        const { id, force } = validateDecommissionParams(params);
        await nodeUseCase.decommission(id, force);
        return null;
    },
});
