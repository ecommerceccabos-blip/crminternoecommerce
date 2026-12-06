export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      ad_expenses: {
        Row: {
          amount: number
          channel: string
          created_at: string
          description: string
          id: string
          month: string
        }
        ComputedFields: never
        Insert: {
          amount?: number
          channel?: string
          created_at?: string
          description?: string
          id?: string
          month: string
        }
        Update: {
          amount?: number
          channel?: string
          created_at?: string
          description?: string
          id?: string
          month?: string
        }
        Relationships: []
      }
      orders: {
        Row: {
          bonuses: number
          buyer_name: string
          cancel_invoice_number: string
          cep: string
          channel: string
          city: string
          created_at: string
          discounts: number
          doc_type: string
          document: string
          external_id: string
          g3_cost: number | null
          g3_unit_cost: number | null
          gross: number
          id: string
          import_position: number | null
          internal_order_id: string
          invoice_number: string
          is_ad_sale: boolean
          is_cancelled: boolean
          is_repeat_customer: boolean
          notes: string
          order_key: string
          other_fees: number
          platform_fees: number
          purpose: string
          quantity: number
          refunds: number
          reverse_shipping: number
          sale_date: string
          shipping_fees: number
          sku: string
          state: string
          status: string
          stock_source: string
          title: string
          total_meters: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bonuses?: number
          buyer_name?: string
          cancel_invoice_number?: string
          cep?: string
          channel: string
          city?: string
          created_at?: string
          discounts?: number
          doc_type?: string
          document?: string
          external_id: string
          g3_cost?: number | null
          g3_unit_cost?: number | null
          gross?: number
          id?: string
          import_position?: number | null
          internal_order_id?: string
          invoice_number?: string
          is_ad_sale?: boolean
          is_cancelled?: boolean
          is_repeat_customer?: boolean
          notes?: string
          order_key: string
          other_fees?: number
          platform_fees?: number
          purpose?: string
          quantity?: number
          refunds?: number
          reverse_shipping?: number
          sale_date?: string
          shipping_fees?: number
          sku?: string
          state?: string
          status?: string
          stock_source?: string
          title?: string
          total_meters?: number
          updated_at?: string
        }
        Update: {
          bonuses?: number
          buyer_name?: string
          cancel_invoice_number?: string
          cep?: string
          channel?: string
          city?: string
          created_at?: string
          discounts?: number
          doc_type?: string
          document?: string
          external_id?: string
          g3_cost?: number | null
          g3_unit_cost?: number | null
          gross?: number
          id?: string
          import_position?: number | null
          internal_order_id?: string
          invoice_number?: string
          is_ad_sale?: boolean
          is_cancelled?: boolean
          is_repeat_customer?: boolean
          notes?: string
          order_key?: string
          other_fees?: number
          platform_fees?: number
          purpose?: string
          quantity?: number
          refunds?: number
          reverse_shipping?: number
          sale_date?: string
          shipping_fees?: number
          sku?: string
          state?: string
          status?: string
          stock_source?: string
          title?: string
          total_meters?: number
          updated_at?: string
        }
        Relationships: []
      }
      sku_costs: {
        Row: {
          description: string
          sku: string
          unit_cost: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          description?: string
          sku: string
          unit_cost?: number
          updated_at?: string
        }
        Update: {
          description?: string
          sku?: string
          unit_cost?: number
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      is_staff: { Args: Record<PropertyKey, never>; Returns: boolean }
      recompute_repeat_customers: {
        Args: Record<PropertyKey, never>
        Returns: undefined
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
