import type { EndpointGateway } from "@nedalto/contract/endpoint/ports.ts";
import {
    validateGetParams,
    validateInvokeParams,
    validateListParams,
    validateReadParams,
    validateSetNameParams,
    validateSetRoomParams,
    validateWriteParams,
} from "@nedalto/contract/endpoint/schemas.ts";

import type { EndpointUseCase } from "../use-cases/endpoint.ts";
import type { EndpointView } from "../views/endpoint.ts";

export interface EndpointHandlerDeps {
    readonly endpointView: EndpointView;
    readonly endpointUseCase: EndpointUseCase;
    readonly endpointGateway: EndpointGateway;
}

export const endpointHandlers = ({ endpointView, endpointUseCase, endpointGateway }: EndpointHandlerDeps) => ({
    "endpoint.list": (params: unknown) => {
        validateListParams(params);
        return endpointView.list();
    },
    "endpoint.get": (params: unknown) => {
        const { id } = validateGetParams(params);
        return endpointView.get(id);
    },
    "endpoint.read": (params: unknown) => {
        const { id, clusterId, attributeId } = validateReadParams(params);
        return endpointGateway.read(id, clusterId, attributeId);
    },
    "endpoint.write": async (params: unknown) => {
        const { id, clusterId, attributeId, value } = validateWriteParams(params);
        await endpointGateway.write(id, clusterId, attributeId, value);
        return null;
    },
    "endpoint.invoke": (params: unknown) => {
        const { id, clusterId, commandId, args } = validateInvokeParams(params);
        return endpointGateway.invoke(id, clusterId, commandId, args);
    },
    "endpoint.setName": (params: unknown) => {
        const { id, name } = validateSetNameParams(params);
        endpointUseCase.rename(id, name);
        return null;
    },
    "endpoint.setRoom": (params: unknown) => {
        const { id, roomId } = validateSetRoomParams(params);
        endpointUseCase.assignRoom(id, roomId);
        return null;
    },
});
