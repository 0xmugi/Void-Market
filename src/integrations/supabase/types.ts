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
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      intel_events: {
        Row: {
          created_at: string
          id: string
          kind: string
          pair: string | null
          payload: Json
          room_id: string | null
          severity: string
        }
        Insert: {
          created_at?: string
          id?: string
          kind: string
          pair?: string | null
          payload?: Json
          room_id?: string | null
          severity?: string
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string
          pair?: string | null
          payload?: Json
          room_id?: string | null
          severity?: string
        }
        Relationships: [
          {
            foreignKeyName: "intel_events_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      price_ticks: {
        Row: {
          high_24h: number | null
          low_24h: number | null
          pair: string
          price: number
          updated_at: string
        }
        Insert: {
          high_24h?: number | null
          low_24h?: number | null
          pair: string
          price: number
          updated_at?: string
        }
        Update: {
          high_24h?: number | null
          low_24h?: number | null
          pair?: string
          price?: number
          updated_at?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          avg_r: number
          badge: string
          consistency: number
          created_at: string
          handle: string
          id: string
          identity_hash: string | null
          identity_salt: string | null
          is_provider: boolean
          last_verified_at: string | null
          losses: number
          max_drawdown: number
          reputation: number
          score: number
          sharpe: number
          signals_published: number
          signals_purchased: number
          total_earned_nox: number
          total_earned_vmt: number
          total_slashed_vmt: number
          total_staked_vmt: number
          total_trades: number
          updated_at: string
          user_id: string | null
          verification_tier: string
          verified_trader: boolean
          wallet_address: string | null
          winrate: number
          wins: number
        }
        Insert: {
          avg_r?: number
          badge?: string
          consistency?: number
          created_at?: string
          handle: string
          id?: string
          identity_hash?: string | null
          identity_salt?: string | null
          is_provider?: boolean
          last_verified_at?: string | null
          losses?: number
          max_drawdown?: number
          reputation?: number
          score?: number
          sharpe?: number
          signals_published?: number
          signals_purchased?: number
          total_earned_nox?: number
          total_earned_vmt?: number
          total_slashed_vmt?: number
          total_staked_vmt?: number
          total_trades?: number
          updated_at?: string
          user_id?: string | null
          verification_tier?: string
          verified_trader?: boolean
          wallet_address?: string | null
          winrate?: number
          wins?: number
        }
        Update: {
          avg_r?: number
          badge?: string
          consistency?: number
          created_at?: string
          handle?: string
          id?: string
          identity_hash?: string | null
          identity_salt?: string | null
          is_provider?: boolean
          last_verified_at?: string | null
          losses?: number
          max_drawdown?: number
          reputation?: number
          score?: number
          sharpe?: number
          signals_published?: number
          signals_purchased?: number
          total_earned_nox?: number
          total_earned_vmt?: number
          total_slashed_vmt?: number
          total_staked_vmt?: number
          total_trades?: number
          updated_at?: string
          user_id?: string | null
          verification_tier?: string
          verified_trader?: boolean
          wallet_address?: string | null
          winrate?: number
          wins?: number
        }
        Relationships: []
      }
      proposals: {
        Row: {
          candidate_handle: string
          candidate_wallet: string | null
          created_at: string
          description: string
          ends_at: string
          id: string
          proposer_id: string | null
          status: string
          title: string
          votes_against: number
          votes_for: number
        }
        Insert: {
          candidate_handle: string
          candidate_wallet?: string | null
          created_at?: string
          description: string
          ends_at?: string
          id?: string
          proposer_id?: string | null
          status?: string
          title: string
          votes_against?: number
          votes_for?: number
        }
        Update: {
          candidate_handle?: string
          candidate_wallet?: string | null
          created_at?: string
          description?: string
          ends_at?: string
          id?: string
          proposer_id?: string | null
          status?: string
          title?: string
          votes_against?: number
          votes_for?: number
        }
        Relationships: [
          {
            foreignKeyName: "proposals_proposer_id_fkey"
            columns: ["proposer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      room_memberships: {
        Row: {
          created_at: string
          id: string
          member_id: string
          room_id: string
          tx_hash: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          member_id: string
          room_id: string
          tx_hash?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          member_id?: string
          room_id?: string
          tx_hash?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "room_memberships_member_id_fkey"
            columns: ["member_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "room_memberships_room_id_fkey"
            columns: ["room_id"]
            isOneToOne: false
            referencedRelation: "rooms"
            referencedColumns: ["id"]
          },
        ]
      }
      rooms: {
        Row: {
          capacity: number
          created_at: string
          description: string
          id: string
          members_count: number
          name: string
          owner_id: string | null
          price_nox: number
          price_vmt: number
          theme: string
          tier: string
        }
        Insert: {
          capacity?: number
          created_at?: string
          description: string
          id?: string
          members_count?: number
          name: string
          owner_id?: string | null
          price_nox: number
          price_vmt: number
          theme: string
          tier?: string
        }
        Update: {
          capacity?: number
          created_at?: string
          description?: string
          id?: string
          members_count?: number
          name?: string
          owner_id?: string | null
          price_nox?: number
          price_vmt?: number
          theme?: string
          tier?: string
        }
        Relationships: [
          {
            foreignKeyName: "rooms_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      signal_attestations: {
        Row: {
          created_at: string
          deadline: string | null
          direction: string | null
          domain: Json
          entry_max: number | null
          entry_min: number | null
          id: string
          message: Json
          nonce: string
          pair: string | null
          position_source: string | null
          position_verified: boolean
          signal_id: string | null
          signature: string
          signer_wallet: string
          trader_id: string
          typed_data_hash: string
          verified_at: string | null
        }
        Insert: {
          created_at?: string
          deadline?: string | null
          direction?: string | null
          domain?: Json
          entry_max?: number | null
          entry_min?: number | null
          id?: string
          message?: Json
          nonce: string
          pair?: string | null
          position_source?: string | null
          position_verified?: boolean
          signal_id?: string | null
          signature: string
          signer_wallet: string
          trader_id: string
          typed_data_hash: string
          verified_at?: string | null
        }
        Update: {
          created_at?: string
          deadline?: string | null
          direction?: string | null
          domain?: Json
          entry_max?: number | null
          entry_min?: number | null
          id?: string
          message?: Json
          nonce?: string
          pair?: string | null
          position_source?: string | null
          position_verified?: boolean
          signal_id?: string | null
          signature?: string
          signer_wallet?: string
          trader_id?: string
          typed_data_hash?: string
          verified_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "signal_attestations_signal_id_fkey"
            columns: ["signal_id"]
            isOneToOne: false
            referencedRelation: "signals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "signal_attestations_trader_id_fkey"
            columns: ["trader_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      signal_escrow: {
        Row: {
          amount_vmt: number
          buyer_id: string
          created_at: string
          id: string
          payout_amount: number
          refund_amount: number
          released_at: string | null
          released_to: string | null
          signal_id: string
          status: string
        }
        Insert: {
          amount_vmt: number
          buyer_id: string
          created_at?: string
          id?: string
          payout_amount?: number
          refund_amount?: number
          released_at?: string | null
          released_to?: string | null
          signal_id: string
          status?: string
        }
        Update: {
          amount_vmt?: number
          buyer_id?: string
          created_at?: string
          id?: string
          payout_amount?: number
          refund_amount?: number
          released_at?: string | null
          released_to?: string | null
          signal_id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "signal_escrow_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "signal_escrow_signal_id_fkey"
            columns: ["signal_id"]
            isOneToOne: false
            referencedRelation: "signals"
            referencedColumns: ["id"]
          },
        ]
      }
      signal_purchases: {
        Row: {
          buyer_id: string
          created_at: string
          id: string
          signal_id: string
          tx_hash: string | null
        }
        Insert: {
          buyer_id: string
          created_at?: string
          id?: string
          signal_id: string
          tx_hash?: string | null
        }
        Update: {
          buyer_id?: string
          created_at?: string
          id?: string
          signal_id?: string
          tx_hash?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "signal_purchases_buyer_id_fkey"
            columns: ["buyer_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "signal_purchases_signal_id_fkey"
            columns: ["signal_id"]
            isOneToOne: false
            referencedRelation: "signals"
            referencedColumns: ["id"]
          },
        ]
      }
      signals: {
        Row: {
          asset: string
          attestation_id: string | null
          author_id: string
          author_order_ref: string | null
          commit_block_number: number | null
          commit_hash: string | null
          commit_payload: string | null
          commit_tx_hash: string | null
          confidence: number
          created_at: string
          current_price: number | null
          direction: string
          encrypted_payload: string | null
          entry_filled: boolean
          entry_max: number | null
          entry_min: number | null
          entry_price: number | null
          entry_timestamp: string | null
          exit_timestamp: string | null
          expiry_at: string | null
          full_content: string
          id: string
          onchain_signal_id: number | null
          outcome: string | null
          pair: string | null
          pnl_percent: number | null
          position_source: string | null
          preview: string
          price_nox: number
          price_vmt: number
          purchases_count: number
          r_multiple: number | null
          reveal_timestamp: string | null
          reveal_tx_hash: string | null
          risk_reward_ratio: number | null
          salt: string | null
          stake_amount: number
          status: string
          stop_loss: number | null
          target_price: number | null
          timeframe: string
          title: string
          verified: boolean
          verified_position: boolean
          views: number
        }
        Insert: {
          asset: string
          attestation_id?: string | null
          author_id: string
          author_order_ref?: string | null
          commit_block_number?: number | null
          commit_hash?: string | null
          commit_payload?: string | null
          commit_tx_hash?: string | null
          confidence: number
          created_at?: string
          current_price?: number | null
          direction: string
          encrypted_payload?: string | null
          entry_filled?: boolean
          entry_max?: number | null
          entry_min?: number | null
          entry_price?: number | null
          entry_timestamp?: string | null
          exit_timestamp?: string | null
          expiry_at?: string | null
          full_content: string
          id?: string
          onchain_signal_id?: number | null
          outcome?: string | null
          pair?: string | null
          pnl_percent?: number | null
          position_source?: string | null
          preview: string
          price_nox?: number
          price_vmt?: number
          purchases_count?: number
          r_multiple?: number | null
          reveal_timestamp?: string | null
          reveal_tx_hash?: string | null
          risk_reward_ratio?: number | null
          salt?: string | null
          stake_amount?: number
          status?: string
          stop_loss?: number | null
          target_price?: number | null
          timeframe?: string
          title: string
          verified?: boolean
          verified_position?: boolean
          views?: number
        }
        Update: {
          asset?: string
          attestation_id?: string | null
          author_id?: string
          author_order_ref?: string | null
          commit_block_number?: number | null
          commit_hash?: string | null
          commit_payload?: string | null
          commit_tx_hash?: string | null
          confidence?: number
          created_at?: string
          current_price?: number | null
          direction?: string
          encrypted_payload?: string | null
          entry_filled?: boolean
          entry_max?: number | null
          entry_min?: number | null
          entry_price?: number | null
          entry_timestamp?: string | null
          exit_timestamp?: string | null
          expiry_at?: string | null
          full_content?: string
          id?: string
          onchain_signal_id?: number | null
          outcome?: string | null
          pair?: string | null
          pnl_percent?: number | null
          position_source?: string | null
          preview?: string
          price_nox?: number
          price_vmt?: number
          purchases_count?: number
          r_multiple?: number | null
          reveal_timestamp?: string | null
          reveal_tx_hash?: string | null
          risk_reward_ratio?: number | null
          salt?: string | null
          stake_amount?: number
          status?: string
          stop_loss?: number | null
          target_price?: number | null
          timeframe?: string
          title?: string
          verified?: boolean
          verified_position?: boolean
          views?: number
        }
        Relationships: [
          {
            foreignKeyName: "signals_attestation_id_fkey"
            columns: ["attestation_id"]
            isOneToOne: false
            referencedRelation: "signal_attestations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "signals_author_id_fkey"
            columns: ["author_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      stake_events: {
        Row: {
          amount_vmt: number
          created_at: string
          id: string
          reason: string | null
          signal_id: string | null
          trader_id: string
          type: string
        }
        Insert: {
          amount_vmt: number
          created_at?: string
          id?: string
          reason?: string | null
          signal_id?: string | null
          trader_id: string
          type: string
        }
        Update: {
          amount_vmt?: number
          created_at?: string
          id?: string
          reason?: string | null
          signal_id?: string | null
          trader_id?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "stake_events_signal_id_fkey"
            columns: ["signal_id"]
            isOneToOne: false
            referencedRelation: "signals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stake_events_trader_id_fkey"
            columns: ["trader_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      trader_pnl_history: {
        Row: {
          created_at: string
          equity: number
          id: string
          open_positions: number
          realized_pnl_24h: number
          roi_pct: number
          snapshot_at: string
          source: string
          trader_id: string
          unrealized_pnl: number
        }
        Insert: {
          created_at?: string
          equity?: number
          id?: string
          open_positions?: number
          realized_pnl_24h?: number
          roi_pct?: number
          snapshot_at?: string
          source: string
          trader_id: string
          unrealized_pnl?: number
        }
        Update: {
          created_at?: string
          equity?: number
          id?: string
          open_positions?: number
          realized_pnl_24h?: number
          roi_pct?: number
          snapshot_at?: string
          source?: string
          trader_id?: string
          unrealized_pnl?: number
        }
        Relationships: [
          {
            foreignKeyName: "trader_pnl_history_trader_id_fkey"
            columns: ["trader_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      trader_positions: {
        Row: {
          break_even_price: number | null
          closed_at: string | null
          created_at: string
          direction: string
          entry_price: number
          id: string
          is_open: boolean
          leverage: number
          margin: number
          mark_price: number
          network: string | null
          opened_at: string | null
          order_price: number | null
          order_ref: string | null
          order_type: string
          pair: string
          raw: Json
          size: number
          source: string
          trader_id: string
          unrealized_pnl: number
          unrealized_pnl_pct: number
          updated_at: string
          verification_id: string | null
        }
        Insert: {
          break_even_price?: number | null
          closed_at?: string | null
          created_at?: string
          direction: string
          entry_price?: number
          id?: string
          is_open?: boolean
          leverage?: number
          margin?: number
          mark_price?: number
          network?: string | null
          opened_at?: string | null
          order_price?: number | null
          order_ref?: string | null
          order_type?: string
          pair: string
          raw?: Json
          size?: number
          source: string
          trader_id: string
          unrealized_pnl?: number
          unrealized_pnl_pct?: number
          updated_at?: string
          verification_id?: string | null
        }
        Update: {
          break_even_price?: number | null
          closed_at?: string | null
          created_at?: string
          direction?: string
          entry_price?: number
          id?: string
          is_open?: boolean
          leverage?: number
          margin?: number
          mark_price?: number
          network?: string | null
          opened_at?: string | null
          order_price?: number | null
          order_ref?: string | null
          order_type?: string
          pair?: string
          raw?: Json
          size?: number
          source?: string
          trader_id?: string
          unrealized_pnl?: number
          unrealized_pnl_pct?: number
          updated_at?: string
          verification_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "trader_positions_trader_id_fkey"
            columns: ["trader_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "trader_positions_verification_id_fkey"
            columns: ["verification_id"]
            isOneToOne: false
            referencedRelation: "trader_verifications"
            referencedColumns: ["id"]
          },
        ]
      }
      trader_verifications: {
        Row: {
          account_label: string | null
          created_at: string
          encrypted_credentials: string | null
          id: string
          last_error: string | null
          last_synced_at: string | null
          metadata: Json
          source: string
          status: string
          tier: string
          trader_id: string
          updated_at: string
          wallet_address: string | null
        }
        Insert: {
          account_label?: string | null
          created_at?: string
          encrypted_credentials?: string | null
          id?: string
          last_error?: string | null
          last_synced_at?: string | null
          metadata?: Json
          source: string
          status?: string
          tier?: string
          trader_id: string
          updated_at?: string
          wallet_address?: string | null
        }
        Update: {
          account_label?: string | null
          created_at?: string
          encrypted_credentials?: string | null
          id?: string
          last_error?: string | null
          last_synced_at?: string | null
          metadata?: Json
          source?: string
          status?: string
          tier?: string
          trader_id?: string
          updated_at?: string
          wallet_address?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "trader_verifications_trader_id_fkey"
            columns: ["trader_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      votes: {
        Row: {
          created_at: string
          id: string
          proposal_id: string
          support: boolean
          voter_id: string
          weight: number
        }
        Insert: {
          created_at?: string
          id?: string
          proposal_id: string
          support: boolean
          voter_id: string
          weight?: number
        }
        Update: {
          created_at?: string
          id?: string
          proposal_id?: string
          support?: boolean
          voter_id?: string
          weight?: number
        }
        Relationships: [
          {
            foreignKeyName: "votes_proposal_id_fkey"
            columns: ["proposal_id"]
            isOneToOne: false
            referencedRelation: "proposals"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "votes_voter_id_fkey"
            columns: ["voter_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      recompute_trader_metrics: {
        Args: { _trader_id: string }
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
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
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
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
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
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
