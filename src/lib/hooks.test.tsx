import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { usePeriod } from "./hooks";

const data = vi.hoisted(() => ({
  fetchOrders: vi.fn(async () => [{ channel: "mercadolivre", external_id: "1", gross: 1000, refunds: 0, platform_fees: 100, shipping_fees: 0, reverse_shipping: 0, other_fees: 0, discounts: 0, bonuses: 0, sku: "A", quantity: 1, g3_cost: 200, is_cancelled: false, is_ad_sale: true, sale_date: "2024-01-10T10:00:00-03:00" }]),
  fetchCosts: vi.fn(async () => ({ map: {}, rows: [] })),
  fetchAds: vi.fn(async () => [{ month: "2024-01-01", amount: 900 }]),
}));
vi.mock("./data", () => data);

describe("ADS da plataforma isolado", () => {
  it("não consulta nem desconta os 900 da aba ADS; mantém 100 de publicidade da venda", async () => {
    const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
    client.setQueryData(["ads", "2024-01", "2024-02"], [{amount: 900}]);
    const wrapper = ({children}: {children: ReactNode}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => usePeriod("2024-01", "2024-02"), {wrapper});
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.dre.ads).toBe(100);
    expect(result.current.dre.profit).toBe(600);
    expect(data.fetchAds).not.toHaveBeenCalled();
    client.clear();
  });

  it("2026 consulta a aba ADS e desconta o lançado, sem os 10% por venda", async () => {
    data.fetchOrders.mockResolvedValueOnce([{ channel: "mercadolivre", external_id: "1", gross: 1000, refunds: 0, platform_fees: 100, shipping_fees: 0, reverse_shipping: 0, other_fees: 0, discounts: 0, bonuses: 0, sku: "A", quantity: 1, g3_cost: 200, is_cancelled: false, is_ad_sale: true, sale_date: "2026-01-10T10:00:00-03:00" }]);
    data.fetchAds.mockResolvedValueOnce([{ month: "2026-01-01", amount: 250 }]);
    const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
    const wrapper = ({children}: {children: ReactNode}) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const { result } = renderHook(() => usePeriod("2026-01-01T00:00:00-03:00", "2026-02-01T00:00:00-03:00"), {wrapper});
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(data.fetchAds).toHaveBeenCalled();
    expect(result.current.dre.ads).toBe(250);
    expect(result.current.dre.profit).toBe(1000 - 100 - 200 - 250);
    client.clear();
  });
});
